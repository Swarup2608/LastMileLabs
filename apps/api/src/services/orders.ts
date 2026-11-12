// Order intake and order mutations (service layer; controllers only validate and call these).
import {
  type Actor,
  type AssessmentTrigger,
  type EmailOrderInput,
  type FieldSource,
  type ListOrdersQuery,
  type OrderFieldsPatch,
  type SetCarrierInput,
  type StructuredOrderInput,
  addDays,
  compactDate,
  istDate,
} from '../domain';
import { EmailOrderInputSchema, ListOrdersQuerySchema } from '../domain';
import { runIntake } from '../agents/intake';
import { cols } from '../db/client';
import type { ClientDoc, OrderDoc, ParsedEmailDoc } from '../db/types';
import { clock } from '../lib/clock';
import { AppError, conflict, notFound } from '../lib/errors';
import { prefixedId, sha256 } from '../lib/ids';
import { revokeTokensForOrder } from '../tokens/update-token';
import { auditEntry } from './audit';
import { EMPTY_PREV, type PipelineCtx, loadPrev, persistPipeline, runPipeline } from './pipeline';
import { refData } from './refdata';

export async function nextOrderId(receivedAt: Date): Promise<string> {
  const day = compactDate(istDate(receivedAt));
  const r = await cols.counters().findOneAndUpdate({ _id: `order:${day}` }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' });
  return `ORD-${day}-${String(r!.seq).padStart(4, '0')}`;
}

/** Reserve n consecutive ids (demo batch). */
export async function reserveOrderIds(date: string, n: number): Promise<string[]> {
  const day = compactDate(date);
  const r = await cols.counters().findOneAndUpdate({ _id: `order:${day}` }, { $inc: { seq: n } }, { upsert: true, returnDocument: 'after' });
  const end = r!.seq;
  return Array.from({ length: n }, (_, i) => `ORD-${day}-${String(end - n + 1 + i).padStart(4, '0')}`);
}

export interface NewOrderFields {
  client: ClientDoc;
  channel: OrderDoc['channel'];
  external_ref: string | null;
  parsed_email_id: string | null;
  demo_date: string | null;
  received_at: Date;
  commitment_type: OrderDoc['commitment_type'];
  destination: Partial<Omit<OrderDoc['destination'], 'region'>>;
  line_items: { product_text?: string | null; sku?: string | null; qty?: number | null }[];
  requested_carrier_id: string | null;
  source: FieldSource;
}

export function newOrderDoc(id: string, f: NewOrderFields, now: Date): OrderDoc {
  const d = f.destination;
  const destination = {
    street: d.street?.trim() || null,
    city: d.city?.trim() || null,
    pincode: d.pincode?.trim() || null,
    contact_phone: d.contact_phone?.trim() || null,
    contact_email: d.contact_email?.trim() || null,
    region: null,
  };
  const line_items = f.line_items.map((l, i) => ({ line_no: i + 1, product_text: l.product_text?.trim() || null, sku: l.sku ?? null, qty: l.qty ?? null }));
  const prov: Record<string, FieldSource> = {};
  if (f.commitment_type) prov.commitment_type = f.source;
  for (const k of ['street', 'city', 'pincode', 'contact_phone', 'contact_email'] as const) if (destination[k]) prov[`destination.${k}`] = f.source;
  line_items.forEach((l, i) => {
    if (l.product_text || l.sku) prov[`line_items[${i}].sku`] = f.source;
    if (l.qty !== null) prov[`line_items[${i}].qty`] = f.source;
  });
  if (f.requested_carrier_id) prov.requested_carrier_id = f.source;
  return {
    _id: id,
    client_id: f.client._id,
    client_name: f.client.client_name,
    client_clause_y: f.client.sla_penalty_clause,
    channel: f.channel,
    external_ref: f.external_ref,
    parsed_email_id: f.parsed_email_id,
    demo_batch: f.demo_date !== null,
    demo_date: f.demo_date,
    received_at: f.received_at,
    pick_list_date: istDate(f.received_at),
    promised_date: null,
    commitment_type: f.commitment_type,
    destination,
    address_status: 'incomplete',
    address_reasons: [],
    line_items,
    requested_carrier_id: f.requested_carrier_id,
    missing_fields: [],
    field_provenance: prov,
    warehouse_ranking: [],
    allocation: { status: 'pending', pending_reason: null, unfulfilled_line_nos: [], nearest_fulfils_all: null, checked_at: null, synthetic: true },
    shipments: [],
    order_assessment_id: null,
    risk: null,
    eta_date: null,
    status: 'needs_review',
    pipeline: [],
    fix_request_summary: null,
    fix_due_at: null,
    pending_notification: false,
    version: 0,
    created_at: now,
    updated_at: now,
  };
}

async function getClient(id: string): Promise<ClientDoc> {
  const c = await cols.clients().findOne({ _id: id });
  if (!c) throw notFound(`Client ${id}`);
  return c;
}

function receivedAt(input: string | undefined, now: Date): Date {
  if (!input) return now;
  const d = new Date(input);
  if (d.getTime() > now.getTime() + 5 * 60_000) throw new AppError('VALIDATION_ERROR', 'received_at must not be more than 5 minutes in the future', [{ path: 'received_at', message: 'in the future' }]);
  return d;
}

async function ctx(actor: Actor, trigger: AssessmentTrigger, requestId?: string, extra: Partial<PipelineCtx> = {}): Promise<PipelineCtx> {
  return { ref: await refData(), actor, trigger, now: clock.now(), useLlm: true, requestId, ...extra };
}

export async function createStructured(input: StructuredOrderInput, actor: Actor, requestId?: string): Promise<{ order: OrderDoc; duplicate: boolean }> {
  const client = await getClient(input.client_id);
  if (input.external_ref) {
    const existing = await cols.orders().findOne({ client_id: input.client_id, external_ref: input.external_ref });
    if (existing) return { order: existing, duplicate: true };
  }
  const c = await ctx(actor, 'ingest', requestId);
  const at = receivedAt(input.received_at, c.now);
  const id = await nextOrderId(at);
  const doc = newOrderDoc(
    id,
    {
      client,
      channel: input.channel,
      external_ref: input.external_ref ?? null,
      parsed_email_id: null,
      demo_date: null,
      received_at: at,
      commitment_type: input.commitment_type ?? null,
      destination: input.destination ?? {},
      line_items: input.line_items ?? [],
      requested_carrier_id: input.carrier_id ?? null,
      source: 'input',
    },
    c.now,
  );
  c.intakeStep = { step: 'intake', status: 'ok', ms: 0, note: 'structured mapping' };
  const r = await runPipeline(doc, EMPTY_PREV, c);
  r.audits.unshift(auditEntry(actor, 'order.created', { type: 'order', id }, { after: { channel: input.channel, external_ref: input.external_ref ?? null, status: r.order.status }, meta: { request_id: requestId } }));
  try {
    return { order: await persistPipeline(r, { isNew: true, actor, requestId }), duplicate: false };
  } catch (e) {
    if ((e as { code?: number }).code === 11000 && input.external_ref) {
      const existing = await cols.orders().findOne({ client_id: input.client_id, external_ref: input.external_ref });
      if (existing) return { order: existing, duplicate: true };
    }
    throw e;
  }
}

export const emailHash = (clientId: string, raw: string) => sha256(`${clientId}\n${raw.replace(/\s+/g, ' ').trim()}`);

export async function createFromEmail(rawInput: EmailOrderInput, actor: Actor, requestId?: string): Promise<{ order: OrderDoc; parsedEmail: ParsedEmailDoc; duplicate: boolean }> {
  const input = EmailOrderInputSchema.parse(rawInput);
  const client = await getClient(input.client_id);
  const hash = emailHash(input.client_id, input.raw_text);
  const dup = await cols.parsedEmails().findOne({ email_hash: hash });
  if (dup?.order_id) {
    const order = await cols.orders().findOne({ _id: dup.order_id });
    if (order) return { order, parsedEmail: dup, duplicate: true };
  }
  const c = await ctx(actor, 'ingest', requestId);
  const at = receivedAt(input.received_at, c.now);
  const t0 = performance.now();
  const intake = await runIntake(input.raw_text);
  const id = await nextOrderId(at);
  const peId = prefixedId('PE');
  const source: FieldSource = intake.mode === 'llm' || intake.mode === 'cache' ? 'llm' : 'rules';
  const doc = newOrderDoc(
    id,
    {
      client,
      channel: input.channel,
      external_ref: null,
      parsed_email_id: peId,
      demo_date: null,
      received_at: at,
      commitment_type: intake.parsed.commitment_type,
      destination: intake.parsed.destination,
      line_items: intake.parsed.line_items,
      requested_carrier_id: intake.parsed.requested_carrier_id,
      source,
    },
    c.now,
  );
  c.intakeStep = {
    step: 'intake',
    status: intake.mode === 'fallback' ? 'degraded' : 'ok',
    ms: Math.round(performance.now() - t0),
    note: intake.too_long ? `input over ${input.raw_text.length > 0 ? 'the LLM limit' : ''}; not parsed` : intake.mode === 'disabled' ? 'rule-based extractor (LLM off)' : intake.mode === 'fallback' ? 'rule-based fallback' : 'LLM',
  };
  const r = await runPipeline(doc, EMPTY_PREV, c);
  if (intake.too_long) {
    r.order.status = 'needs_review';
  }
  const pe: ParsedEmailDoc = {
    _id: peId,
    client_id: input.client_id,
    channel: input.channel,
    raw_text: input.raw_text,
    email_hash: hash,
    received_at: at,
    parsed_json: intake.parsed,
    field_confidence: intake.field_confidence,
    missing_fields: r.order.missing_fields,
    dropped_by_no_invention_check: intake.dropped_by_no_invention_check,
    injection_flags: intake.injection_flags,
    mode: intake.mode,
    status: r.order.status === 'needs_review' ? 'needs_review' : 'parsed',
    order_id: id,
    created_at: c.now,
  };
  try {
    await cols.parsedEmails().insertOne(pe);
  } catch (e) {
    if ((e as { code?: number }).code === 11000) {
      const d = await cols.parsedEmails().findOne({ email_hash: hash });
      const order = d?.order_id ? await cols.orders().findOne({ _id: d.order_id }) : null;
      if (d && order) return { order, parsedEmail: d, duplicate: true };
    }
    throw e;
  }
  r.audits.unshift(
    auditEntry(actor, 'order.created', { type: 'order', id }, { after: { channel: input.channel, parsed_email_id: peId, status: r.order.status, intake_mode: intake.mode, injection_flags: intake.injection_flags.length }, meta: { request_id: requestId } }),
  );
  const order = await persistPipeline(r, { isNew: true, actor, requestId });
  return { order, parsedEmail: pe, duplicate: false };
}

async function loadOrder(id: string): Promise<OrderDoc> {
  const o = await cols.orders().findOne({ _id: id });
  if (!o) throw notFound(`Order ${id}`);
  return o;
}

/** Re-run the pipeline on an existing order (fields changed, client update, carrier change, rules, rerun). */
export async function reprocess(o: OrderDoc, actor: Actor, trigger: AssessmentTrigger, requestId?: string, mutatePrev?: (p: Awaited<ReturnType<typeof loadPrev>>) => void, auditExtra: ReturnType<typeof auditEntry>[] = []): Promise<OrderDoc> {
  const prev = await loadPrev(o);
  mutatePrev?.(prev);
  const c = await ctx(actor, trigger, requestId);
  const r = await runPipeline(o, prev, c);
  r.audits.unshift(...auditExtra);
  return persistPipeline(r, { isNew: false, expectedVersion: o.version, actor, requestId });
}

export async function updateFields(id: string, patch: OrderFieldsPatch, actor: Actor, requestId?: string): Promise<OrderDoc> {
  const o = await loadOrder(id);
  if (o.version !== patch.expected_version) throw conflict('Order was changed by someone else; reload and try again', { expected_version: patch.expected_version, current_version: o.version });
  if (o.status === 'discarded') throw conflict('Order is discarded');
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const next: OrderDoc = structuredClone(o);
  if (patch.commitment_type !== undefined) {
    before.commitment_type = o.commitment_type;
    next.commitment_type = patch.commitment_type;
    after.commitment_type = patch.commitment_type;
    next.field_provenance.commitment_type = 'staff';
  }
  if (patch.destination) {
    for (const [k, v] of Object.entries(patch.destination) as [keyof typeof patch.destination, string | null | undefined][]) {
      if (v === undefined) continue;
      before[`destination.${k}`] = o.destination[k];
      next.destination[k] = v?.trim() || null;
      after[`destination.${k}`] = next.destination[k];
      next.field_provenance[`destination.${k}`] = 'staff';
    }
  }
  if (patch.line_items) {
    before.line_items = o.line_items;
    next.line_items = patch.line_items.map((l, i) => ({ line_no: i + 1, product_text: l.product_text?.trim() || null, sku: l.sku ?? null, qty: l.qty ?? null }));
    after.line_items = next.line_items;
    for (const k of Object.keys(next.field_provenance)) if (k.startsWith('line_items')) delete next.field_provenance[k];
    next.line_items.forEach((_, i) => {
      next.field_provenance[`line_items[${i}].sku`] = 'staff';
      next.field_provenance[`line_items[${i}].qty`] = 'staff';
    });
  }
  return reprocess(next, actor, 'fields_updated', requestId, undefined, [auditEntry(actor, 'order.fields_updated', { type: 'order', id }, { before, after, meta: { request_id: requestId } })]);
}

export async function discardOrder(id: string, reason: string, actor: Actor, requestId?: string): Promise<OrderDoc> {
  const o = await loadOrder(id);
  if (o.status === 'discarded') throw conflict('Order is already discarded');
  const now = clock.now();
  const res = await cols.orders().findOneAndUpdate(
    { _id: id, version: o.version },
    { $set: { status: 'discarded', discard_reason: reason, fix_due_at: null, pending_notification: false, updated_at: now }, $inc: { version: 1 } },
    { returnDocument: 'after' },
  );
  if (!res) throw conflict('Order was changed by someone else; reload and try again');
  const fr = await cols.fixRequests().findOneAndUpdate({ order_id: id, status: { $in: ['draft', 'sent_simulated'] } }, { $set: { status: 'cancelled', cancelled_reason: 'order_discarded', resolved_by: actor, resolved_at: now } });
  if (fr) await cols.orders().updateOne({ _id: id }, { $set: { 'fix_request_summary.status': 'cancelled' } });
  await revokeTokensForOrder(id, now);
  const drafts = await cols.notifications().find({ order_id: id, status: 'draft' }).toArray();
  await cols.notifications().updateMany({ order_id: id, status: 'draft' }, { $set: { status: 'rejected', rejected_by: actor, rejected_at: now, reject_reason: `order discarded: ${reason}` } });
  await cols.audit().insertMany([
    auditEntry(actor, 'order.discarded', { type: 'order', id }, { before: { status: o.status }, after: { status: 'discarded' }, reason, meta: { request_id: requestId } }),
    ...(fr ? [auditEntry(actor, 'fix_request.cancelled', { type: 'fix_request', id: fr._id }, { before: { status: fr.status }, after: { status: 'cancelled' }, reason: 'order_discarded', meta: { request_id: requestId } })] : []),
    ...drafts.map((d) => auditEntry(actor, 'notification.rejected', { type: 'notification', id: d._id }, { before: { status: 'draft' }, after: { status: 'rejected' }, reason: 'order discarded', meta: { request_id: requestId } })),
  ]);
  return (await cols.orders().findOne({ _id: id }))!;
}

export async function rerunOrder(id: string, actor: Actor, requestId?: string): Promise<OrderDoc> {
  const o = await loadOrder(id);
  if (o.status === 'discarded') throw conflict('Order is discarded');
  return reprocess(o, actor, 'rerun', requestId, undefined, [auditEntry(actor, 'order.rerun', { type: 'order', id }, { meta: { request_id: requestId } })]);
}

export async function setShipmentCarrier(id: string, shipmentId: string, input: SetCarrierInput, actor: Actor, requestId?: string): Promise<OrderDoc> {
  const o = await loadOrder(id);
  if (!o.shipments.length || o.status !== 'scored') throw new AppError('NEEDS_REVIEW', 'The order has no allocation yet');
  if (o.version !== input.expected_version) throw conflict('Order was changed by someone else; reload and try again', { expected_version: input.expected_version, current_version: o.version });
  const s = o.shipments.find((x) => x.shipment_id === shipmentId);
  if (!s) throw notFound(`Shipment ${shipmentId}`);
  const cand = s.suggestion?.candidates.find((c) => c.carrier_id === input.carrier_id);
  if (!cand) throw new AppError('VALIDATION_ERROR', 'carrier_id is not a candidate for this shipment', [{ path: 'carrier_id', message: 'not a candidate' }]);
  if (cand.bad_lane && !input.override_reason)
    throw new AppError('VALIDATION_ERROR', 'Choosing a bad-lane carrier requires override_reason', [{ path: 'override_reason', message: 'required for a BAD_LANE carrier' }]);
  const audit = auditEntry(actor, 'shipment.carrier_changed', { type: 'order', id }, {
    before: { shipment_id: shipmentId, carrier_id: s.carrier_id, carrier_source: s.carrier_source },
    after: { shipment_id: shipmentId, carrier_id: input.carrier_id, carrier_source: 'staff' },
    reason: input.override_reason ?? null,
    meta: { request_id: requestId },
  });
  return reprocess(
    o,
    actor,
    'carrier_changed',
    requestId,
    (prev) => {
      prev.shipments = prev.shipments.map((x) => (x.shipment_id === shipmentId ? { ...x, carrier_id: input.carrier_id, carrier_source: 'staff', override_reason: input.override_reason ?? null } : x));
    },
    [audit],
  );
}

export async function listOrders(raw: ListOrdersQuery): Promise<{ items: OrderDoc[]; total: number; page: number; page_size: number }> {
  const q = ListOrdersQuerySchema.parse(raw);
  const filter: Record<string, unknown> = {};
  if (q.status) filter.status = { $in: q.status };
  else filter.status = { $ne: 'discarded' };
  if (q.risk_level) filter['risk.level'] = { $in: q.risk_level };
  if (q.channel) filter.channel = q.channel;
  if (q.demo_batch !== undefined) filter.demo_batch = q.demo_batch;
  if (q.client_id) filter.client_id = q.client_id;
  if (q.q) {
    // literal prefix (regex metacharacters escaped); order ids are upper-case, names/cities case-insensitive
    const p = q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [{ _id: { $regex: `^${p.toUpperCase()}` } }, { client_name: { $regex: `^${p}`, $options: 'i' } }, { 'destination.city': { $regex: `^${p}`, $options: 'i' } }];
  }
  if (q.scope === 'today') {
    const today = istDate(clock.now());
    filter.pick_list_date = { $in: [today, addDays(today, 1)] };
  }
  const page = q.page as number;
  const page_size = q.page_size as number;
  let itemsQuery: Promise<OrderDoc[]>;
  if (q.sort === 'due_at_asc') {
    // Mongo sorts null/missing first in ascending order, which would put orders with no open deadline (request already
    // sent) ahead of the most urgent ones and break paging. A sentinel date makes "no deadline" sort last, globally.
    itemsQuery = cols
      .orders()
      .aggregate<OrderDoc>([
        { $match: filter },
        { $addFields: { _due_sort: { $ifNull: ['$fix_due_at', new Date('9999-12-31T00:00:00Z')] } } },
        { $sort: { _due_sort: 1, received_at: 1, _id: 1 } },
        { $skip: (page - 1) * page_size },
        { $limit: page_size },
        { $project: { _due_sort: 0 } },
      ])
      .toArray();
  } else {
    const sort: Record<string, 1 | -1> = q.sort === 'rupees_at_risk_desc' ? { 'risk.rupees_at_risk_inr': -1, _id: 1 } : { received_at: -1, _id: -1 };
    itemsQuery = cols.orders().find(filter).sort(sort).skip((page - 1) * page_size).limit(page_size).toArray();
  }
  const [items, total] = await Promise.all([itemsQuery, cols.orders().countDocuments(filter)]);
  return { items, total, page, page_size };
}

export { loadOrder };
