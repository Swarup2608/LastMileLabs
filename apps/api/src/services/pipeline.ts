// R-PIPE orchestrator (BLUEPRINT §8): validate → (needs_review: order-level assessment + fix-request draft) →
// warehouse ranking → stock check/split → carrier suggestion → risk per shipment → explanation → notification draft.
// Deterministic; computes everything first (runPipeline), then writes (persistPipeline).
import {
  type Actor,
  type AssessmentTrigger,
  type PipelineStep,
  type PipelineStepName,
  RISK_RANK,
  type RiskLevel,
  completeness,
  etaDate,
  extraTransitDays,
  fixRequestDraft,
  fixRequestDueAt,
  istHour,
  pickListDate,
  planAllocation,
  promisedDate,
  rankWarehouses,
} from '../domain';
import { candidatesFor, suggestCarrier } from '../agents/carrier';
import { explain } from '../agents/explainer';
import { draftNotification } from '../agents/notification';
import { assess } from '../agents/risk';
import { cols } from '../db/client';
import type { AuditDoc, FixRequestDoc, NotificationDoc, OrderDoc, RiskAssessmentDoc, ShipmentDoc } from '../db/types';
import { conflict } from '../lib/errors';
import { prefixedId } from '../lib/ids';
import { inventoryProvider } from '../inventory/provider';
import { resolveSku, skuById } from '../seed/catalog';
import { auditEntry } from './audit';
import type { RefData } from './refdata';
import { revokeTokensForOrder } from '../tokens/update-token';

export interface PipelineCtx {
  ref: RefData;
  actor: Actor;
  trigger: AssessmentTrigger;
  now: Date;
  useLlm: boolean;
  requestId?: string;
  intakeStep?: PipelineStep;
}

export interface PrevState {
  status: OrderDoc['status'] | null;
  risk_level: RiskLevel | null;
  eta: string | null;
  openFix: FixRequestDoc | null;
  openDraft: NotificationDoc | null;
  assessmentIds: string[];
  shipments: ShipmentDoc[];
}

export const EMPTY_PREV: PrevState = { status: null, risk_level: null, eta: null, openFix: null, openDraft: null, assessmentIds: [], shipments: [] };

export interface PipelineResult {
  order: OrderDoc;
  assessments: RiskAssessmentDoc[];
  supersede: string[];
  fixCreate: FixRequestDoc | null;
  fixUpdate: { id: string; missing_fields: string[]; draft: { subject: string; body: string } } | null;
  fixClose: { id: string; status: 'completed' | 'cancelled'; reason: 'staff_completed' | null } | null;
  notificationCreate: NotificationDoc | null;
  staleDraftId: string | null;
  audits: AuditDoc[];
}

export async function loadPrev(order: OrderDoc): Promise<PrevState> {
  const [openFix, openDraft] = await Promise.all([
    cols.fixRequests().findOne({ order_id: order._id, status: { $in: ['draft', 'sent_simulated'] } }),
    cols.notifications().findOne({ order_id: order._id, status: 'draft' }),
  ]);
  return {
    status: order.status,
    risk_level: order.risk?.level ?? null,
    eta: order.eta_date,
    openFix,
    openDraft,
    assessmentIds: [...(order.risk?.assessment_ids ?? []), ...(order.order_assessment_id ? [order.order_assessment_id] : [])],
    shipments: order.shipments,
  };
}

const step = (name: PipelineStepName, status: PipelineStep['status'], t0: number, note: string | null = null): PipelineStep => ({ step: name, status, ms: Math.max(0, Math.round(performance.now() - t0)), note });

export async function runPipeline(input: OrderDoc, prev: PrevState, ctx: PipelineCtx): Promise<PipelineResult> {
  const { ref, now } = ctx;
  const { rules } = ref;
  const o: OrderDoc = structuredClone(input);
  const pipeline: PipelineStep[] = [ctx.intakeStep ?? { step: 'intake', status: 'skipped', ms: 0, note: 'fields already parsed' }];
  const result: PipelineResult = {
    order: o,
    assessments: [],
    supersede: prev.assessmentIds,
    fixCreate: null,
    fixUpdate: null,
    fixClose: null,
    notificationCreate: null,
    staleDraftId: null,
    audits: [],
  };
  const clauseY = o.client_clause_y;

  // 2. address + completeness
  let t0 = performance.now();
  o.line_items = o.line_items.map((l) => {
    const bySku = l.sku ? skuById(l.sku) : null;
    const item = bySku ?? resolveSku(l.product_text);
    return { ...l, sku: item?.sku ?? null };
  });
  const comp = completeness(o.commitment_type, o.destination, o.line_items);
  o.address_status = comp.address_status;
  o.address_reasons = comp.address_reasons;
  o.missing_fields = comp.missing_fields;
  if (comp.city) o.destination.city = comp.city;
  o.destination.region = comp.region;
  o.pick_list_date = pickListDate(rules, o.received_at);
  o.promised_date = promisedDate(rules, o.received_at, o.commitment_type);
  pipeline.push(step('address_validation', 'ok', t0, comp.address_reasons.length ? comp.address_reasons.join(', ') : null));

  const receivedHour = istHour(o.received_at);
  const orderLevel = (stockOut: boolean | null): RiskAssessmentDoc =>
    assess(ref, {
      order_id: o._id,
      shipment_id: null,
      inputs: {
        commitment_type: o.commitment_type,
        received_hour: receivedHour,
        address_status: o.address_status,
        stock_out: stockOut,
        carrier_id: o.requested_carrier_id,
        region: o.destination.region,
      },
      clauseY,
      trigger: ctx.trigger,
      now,
      actionCtx: { pick_list_date: o.pick_list_date, current_carrier_id: o.requested_carrier_id, region: o.destination.region },
    });

  const finishOrderLevel = async (a: RiskAssessmentDoc) => {
    t0 = performance.now();
    a.explanation = await explain(ref, a, { pick_list_date: o.pick_list_date, warehouse_id: null, nearest_warehouse_id: o.warehouse_ranking[0]?.warehouse_id ?? null }, ctx.useLlm);
    pipeline.push(step('explanation', a.explanation.mode === 'fallback' ? 'degraded' : 'ok', t0, a.explanation.mode === 'llm' || a.explanation.mode === 'cache' ? null : 'template'));
    result.assessments = [a];
    o.order_assessment_id = a._id;
    o.shipments = [];
    o.eta_date = null;
    o.risk = { level: a.risk_level, p_late: a.p_late, rupees_at_risk_inr: a.rupees_at_risk_inr, causes: a.causes, unknown_causes: a.unknown_causes, rules_version: rules.version, assessed_at: now, assessment_ids: [] };
  };

  // 3. needs_review
  if (o.missing_fields.length) {
    o.status = 'needs_review';
    o.warehouse_ranking = [];
    o.allocation = { status: 'pending', pending_reason: `needs ${o.missing_fields.join(', ')}`, unfulfilled_line_nos: [], nearest_fulfils_all: null, checked_at: null, synthetic: true };
    for (const s of ['warehouse_ranking', 'inventory_check', 'carrier_suggestion'] as const) pipeline.push({ step: s, status: 'skipped', ms: 0, note: 'order incomplete' });
    t0 = performance.now();
    const a = orderLevel(null);
    pipeline.push(step('risk_scoring', 'ok', t0, 'order-level (allocation pending)'));
    await finishOrderLevel(a);
    t0 = performance.now();
    const draft = fixRequestDraft(o._id, o.missing_fields, rules.update_token_ttl_hours);
    if (!prev.openFix) {
      result.fixCreate = {
        _id: prefixedId('FR'),
        order_id: o._id,
        demo_batch: o.demo_batch,
        missing_fields: o.missing_fields,
        draft,
        to: `client:${o.client_id} (simulated)`,
        status: 'draft',
        created_at: now,
        due_at: fixRequestDueAt(rules, now, o.pick_list_date),
        sent_at: null,
        sent_by: null,
        sent_reason: null,
        processed_at: null,
        token_jti: null,
        update_link: null,
        resolved_by: null,
        resolved_at: null,
        cancelled_reason: null,
      };
      pipeline.push(step('fix_request_draft', 'ok', t0, `due ${result.fixCreate.due_at.toISOString()}`));
    } else if (prev.openFix.status === 'draft' && prev.openFix.missing_fields.join() !== o.missing_fields.join()) {
      result.fixUpdate = { id: prev.openFix._id, missing_fields: o.missing_fields, draft };
      pipeline.push(step('fix_request_draft', 'ok', t0, 'draft updated to the current missing fields'));
    } else pipeline.push(step('fix_request_draft', 'skipped', t0, 'open fix request exists'));
    pipeline.push({ step: 'notification_draft', status: 'skipped', ms: 0, note: 'order needs review' });
    if (prev.openDraft) result.staleDraftId = prev.openDraft._id;
    return finalize(o, prev, result, pipeline, now);
  }

  // complete → close any open fix request
  if (prev.openFix) {
    result.fixClose = ctx.actor.type === 'client' ? { id: prev.openFix._id, status: 'completed', reason: null } : { id: prev.openFix._id, status: 'cancelled', reason: 'staff_completed' };
  }

  // 4. warehouse ranking
  t0 = performance.now();
  const ranked = rankWarehouses(ref.distancesTo(o.destination.city!), (km) => extraTransitDays(rules, km));
  o.warehouse_ranking = ranked.map(({ rank, warehouse_id, km }) => ({ rank, warehouse_id, km }));
  pipeline.push(step('warehouse_ranking', 'ok', t0, `rank 1 = ${ranked[0]?.warehouse_id}`));

  // 5. stock check / split (synthetic inventory, read-only)
  t0 = performance.now();
  const lines = o.line_items.map((l, i) => ({ line_no: l.line_no ?? i + 1, sku: l.sku!, qty: l.qty! }));
  const avail = await inventoryProvider().availability(
    lines.map((l) => l.sku),
    ranked.map((r) => r.warehouse_id),
  );
  const plan = planAllocation(ranked, lines, avail, rules.max_shipments_per_order);
  o.allocation = {
    status: plan.status === 'allocated' ? 'allocated' : 'blocked',
    pending_reason: plan.blocked_reason === 'TOO_MANY_SHIPMENTS' ? `needs more than ${rules.max_shipments_per_order} shipments` : plan.blocked_reason === 'NOT_STOCKED' ? 'line not fully stocked at any warehouse' : null,
    unfulfilled_line_nos: plan.unfulfilled_line_nos,
    nearest_fulfils_all: plan.nearest_fulfils_all,
    checked_at: now,
    synthetic: true,
  };
  pipeline.push(step('inventory_check', 'ok', t0, plan.status === 'allocated' ? `${plan.shipments.length} shipment(s)` : `blocked: ${o.allocation.pending_reason}`));

  if (plan.status === 'blocked') {
    o.status = 'allocation_blocked';
    pipeline.push({ step: 'carrier_suggestion', status: 'skipped', ms: 0, note: 'allocation blocked' });
    t0 = performance.now();
    const a = orderLevel(true);
    pipeline.push(step('risk_scoring', 'ok', t0, 'order-level (allocation blocked)'));
    await finishOrderLevel(a);
    pipeline.push({ step: 'fix_request_draft', status: 'skipped', ms: 0, note: null });
    pipeline.push({ step: 'notification_draft', status: 'skipped', ms: 0, note: 'allocation blocked' });
    if (prev.openDraft) result.staleDraftId = prev.openDraft._id;
    return finalize(o, prev, result, pipeline, now);
  }

  // 6. carrier per shipment
  t0 = performance.now();
  const shipments: ShipmentDoc[] = [];
  let carrierDegraded = false;
  for (const [i, s] of plan.shipments.entries()) {
    const candidates = candidatesFor(ref, s.km, o.destination.region!);
    const suggestion = await suggestCarrier(ref, candidates, o.destination.region!, {
      useLlm: ctx.useLlm && !o.requested_carrier_id,
      order_id: o._id,
      city: o.destination.city!,
      warehouse_id: s.warehouse_id,
      lines: o.line_items.filter((l) => s.line_nos.includes(l.line_no)),
    });
    if (suggestion.mode === 'fallback') carrierDegraded = true;
    const prevStaff = prev.shipments.find((p) => p.warehouse_id === s.warehouse_id && p.carrier_source === 'staff');
    // precedence: staff choice (survives re-runs) → carrier that came with the order → applied suggestion
    const [carrier_id, carrier_source, override_reason] = prevStaff
      ? [prevStaff.carrier_id, 'staff' as const, prevStaff.override_reason ?? null]
      : o.requested_carrier_id
        ? [o.requested_carrier_id, 'input' as const, null]
        : [suggestion.carrier_id, 'suggested' as const, null];
    shipments.push({
      shipment_id: `${o._id}-S${i + 1}`,
      warehouse_id: s.warehouse_id,
      rank: s.rank,
      km: Math.round(s.km),
      extra_transit_days: s.extra_transit_days,
      line_nos: s.line_nos,
      stock_out: s.rank !== 1,
      carrier_id,
      carrier_source,
      override_reason,
      suggestion,
      assessment_id: null,
    });
  }
  pipeline.push(step('carrier_suggestion', carrierDegraded ? 'degraded' : 'ok', t0, ctx.useLlm ? null : 'deterministic (LLM off)'));

  // 7–8. risk + explanation per shipment
  t0 = performance.now();
  const assessments = shipments.map((s) =>
    assess(ref, {
      order_id: o._id,
      shipment_id: s.shipment_id,
      inputs: { commitment_type: o.commitment_type, received_hour: receivedHour, address_status: o.address_status, stock_out: s.stock_out, carrier_id: s.carrier_id, region: o.destination.region },
      clauseY,
      trigger: ctx.trigger,
      now,
      actionCtx: {
        pick_list_date: o.pick_list_date,
        source_warehouse_id: s.warehouse_id,
        nearest_warehouse_id: ranked[0].warehouse_id,
        extra_km: Math.max(0, s.km - ranked[0].km),
        suggested_carrier_id: s.suggestion?.carrier_id ?? null,
        current_carrier_id: s.carrier_id,
        region: o.destination.region,
      },
    }),
  );
  pipeline.push(step('risk_scoring', 'ok', t0, `${assessments.length} shipment assessment(s)`));
  t0 = performance.now();
  let explDegraded = false;
  for (const [i, a] of assessments.entries()) {
    a.explanation = await explain(ref, a, { pick_list_date: o.pick_list_date, warehouse_id: shipments[i].warehouse_id, nearest_warehouse_id: ranked[0].warehouse_id }, ctx.useLlm);
    if (a.explanation.mode === 'fallback') explDegraded = true;
    shipments[i].assessment_id = a._id;
  }
  pipeline.push(step('explanation', explDegraded ? 'degraded' : 'ok', t0, ctx.useLlm ? null : 'template'));

  o.shipments = shipments;
  o.order_assessment_id = null;
  result.assessments = assessments;
  const level = assessments.reduce<RiskLevel>((m, a) => (RISK_RANK[a.risk_level] > RISK_RANK[m] ? a.risk_level : m), 'LOW');
  const union = (k: 'causes' | 'unknown_causes') => rules.attribution_order.filter((c) => assessments.some((a) => a[k].includes(c)));
  o.risk = {
    level,
    p_late: Math.max(...assessments.map((a) => a.p_late)),
    rupees_at_risk_inr: assessments.reduce((s, a) => s + a.rupees_at_risk_inr, 0),
    causes: union('causes'),
    unknown_causes: union('unknown_causes'),
    rules_version: rules.version,
    assessed_at: now,
    assessment_ids: assessments.map((a) => a._id),
  };
  o.eta_date = etaDate(rules, o.pick_list_date, o.commitment_type, shipments.map((s) => s.extra_transit_days));
  o.status = 'scored';
  pipeline.push({ step: 'fix_request_draft', status: 'skipped', ms: 0, note: result.fixClose ? `open fix request ${result.fixClose.status}` : null });

  // 9. notification
  t0 = performance.now();
  const becameHigh = level === 'HIGH' && (prev.risk_level !== 'HIGH' || prev.status !== 'scored');
  if (becameHigh && !prev.openDraft) {
    const facts = { causes: o.risk.causes, promised_date: o.promised_date, eta_date: o.eta_date, risk_level: level };
    const d = await draftNotification({ order_id: o._id, client_name: o.client_name, ...facts }, ctx.useLlm);
    result.notificationCreate = {
      _id: prefixedId('NTF'),
      order_id: o._id,
      client_name: o.client_name,
      kind: 'delay',
      draft: { subject: d.subject, body: d.body },
      facts,
      mode: d.mode,
      status: 'draft',
      stale: false,
      created_by: { type: 'system', role: null, user_id: null, email: null, name: 'notification-agent' },
      created_at: now,
      edits: [],
      approved_by: null,
      approved_at: null,
      sent_at: null,
      simulated: true,
      rejected_by: null,
      rejected_at: null,
      reject_reason: null,
    };
    pipeline.push(step('notification_draft', d.mode === 'fallback' ? 'degraded' : 'ok', t0, 'draft created; needs staff approval'));
  } else {
    if (prev.openDraft && (prev.risk_level !== level || prev.eta !== o.eta_date || draftFactsChanged(prev.openDraft.facts, { causes: o.risk.causes, promised_date: o.promised_date, eta_date: o.eta_date, risk_level: level }).length))
      result.staleDraftId = prev.openDraft._id;
    pipeline.push(step('notification_draft', 'skipped', t0, prev.openDraft ? 'open draft exists' : level === 'HIGH' ? 'already HIGH' : 'not HIGH (manual draft only)'));
  }
  return finalize(o, prev, result, pipeline, now);
}

/**
 * Which facts a delay draft was written from no longer hold (G5). The draft text names the causes, the promised date,
 * the ETA and the level, so a change to any of them (including the set of causes alone, e.g. BAD_LANE dropping out
 * after a carrier switch) makes the text outdated. Cause order is ignored.
 */
export function draftFactsChanged(drafted: NotificationDoc['facts'], current: NotificationDoc['facts']): Array<keyof NotificationDoc['facts']> {
  const changed: Array<keyof NotificationDoc['facts']> = [];
  const a = [...new Set(drafted.causes)].sort();
  const b = [...new Set(current.causes)].sort();
  if (a.length !== b.length || a.some((c, i) => c !== b[i])) changed.push('causes');
  if ((drafted.promised_date ?? null) !== (current.promised_date ?? null)) changed.push('promised_date');
  if ((drafted.eta_date ?? null) !== (current.eta_date ?? null)) changed.push('eta_date');
  if (drafted.risk_level !== current.risk_level) changed.push('risk_level');
  return changed;
}

function finalize(o: OrderDoc, prev: PrevState, r: PipelineResult, pipeline: PipelineStep[], now: Date): PipelineResult {
  o.pipeline = pipeline;
  o.updated_at = now;
  const fr = r.fixCreate ?? (prev.openFix && !r.fixClose ? prev.openFix : null);
  o.fix_request_summary = fr ? { fix_request_id: fr._id, status: fr.status, due_at: fr.due_at, sent_at: fr.sent_at } : r.fixClose && prev.openFix ? { fix_request_id: prev.openFix._id, status: r.fixClose.status, due_at: prev.openFix.due_at, sent_at: prev.openFix.sent_at } : o.fix_request_summary;
  o.fix_due_at = fr && fr.status === 'draft' ? fr.due_at : null;
  o.pending_notification = !!(r.notificationCreate || prev.openDraft);
  return r;
}

/** Writes a pipeline result. New orders are inserted (version 0); updates require the expected version. */
export async function persistPipeline(r: PipelineResult, opts: { isNew: boolean; expectedVersion?: number; actor: Actor; requestId?: string }): Promise<OrderDoc> {
  const o = r.order;
  if (opts.isNew) {
    o.version = 0;
    await cols.orders().insertOne(o);
  } else {
    const expected = opts.expectedVersion ?? o.version;
    const { _id, ...rest } = o;
    const res = await cols.orders().findOneAndUpdate({ _id, version: expected }, { $set: { ...rest, version: expected + 1 } }, { returnDocument: 'after' });
    if (!res) throw conflict('Order was changed by someone else; reload and try again', { expected_version: expected });
    Object.assign(o, res);
  }
  if (r.assessments.length) await cols.assessments().insertMany(r.assessments);
  if (r.supersede.length) {
    for (const oldId of r.supersede) {
      const old = await cols.assessments().findOne({ _id: oldId }, { projection: { shipment_id: 1 } });
      const replacement = r.assessments.find((a) => a.shipment_id && a.shipment_id === old?.shipment_id) ?? r.assessments[0];
      await cols.assessments().updateOne({ _id: oldId, superseded_by: null }, { $set: { superseded_by: replacement?._id ?? null } });
    }
  }
  const meta = { request_id: opts.requestId };
  if (r.fixCreate) {
    await cols.fixRequests().insertOne(r.fixCreate);
    if (!r.fixCreate.demo_batch) {
      const { scheduleFixRequest } = await import('../jobs/queue');
      await scheduleFixRequest(r.fixCreate._id, r.fixCreate.due_at);
    }
  }
  if (r.fixUpdate) await cols.fixRequests().updateOne({ _id: r.fixUpdate.id, status: 'draft' }, { $set: { missing_fields: r.fixUpdate.missing_fields, draft: r.fixUpdate.draft } });
  if (r.fixClose) {
    const now = o.updated_at;
    const done = await cols.fixRequests().findOneAndUpdate(
      { _id: r.fixClose.id, status: { $in: ['draft', 'sent_simulated'] } },
      { $set: { status: r.fixClose.status, resolved_by: opts.actor, resolved_at: now, cancelled_reason: r.fixClose.reason } },
    );
    await revokeTokensForOrder(o._id, now);
    if (done)
      r.audits.push(
        auditEntry(opts.actor, r.fixClose.status === 'completed' ? 'fix_request.completed' : 'fix_request.cancelled', { type: 'fix_request', id: r.fixClose.id }, { before: { status: done.status }, after: { status: r.fixClose.status }, reason: r.fixClose.reason, meta }),
      );
  }
  if (r.notificationCreate) {
    try {
      await cols.notifications().insertOne(r.notificationCreate);
      r.audits.push(auditEntry(r.notificationCreate.created_by, 'notification.drafted', { type: 'notification', id: r.notificationCreate._id }, { after: { status: 'draft', order_id: o._id }, meta }));
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e; // one open draft per order
    }
  }
  if (r.staleDraftId) await cols.notifications().updateOne({ _id: r.staleDraftId, status: 'draft' }, { $set: { stale: true } });
  if (r.audits.length) await cols.audit().insertMany(r.audits);
  return o;
}
