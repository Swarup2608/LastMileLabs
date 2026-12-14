// DB documents → response shapes in .forge/contracts/openapi.yaml (ISO strings, ids renamed).
import type { FixRequest, Notification, Order, OrderSummary, RiskAssessment } from '../domain';
import { cols } from '../db/client';
import type { ClientDoc, FixRequestDoc, NotificationDoc, OrderDoc, RiskAssessmentDoc } from '../db/types';
import { skuById } from '../seed/catalog';

export const UPDATE_LINK_REDACTED = '[update link hidden for read-only roles]';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function assessmentOut(a: RiskAssessmentDoc): RiskAssessment {
  return {
    assessment_id: a._id,
    order_id: a.order_id,
    shipment_id: a.shipment_id,
    scope: 'pre_shipment',
    causes: a.causes,
    unknown_causes: a.unknown_causes,
    primary_cause: a.primary_cause,
    risk_level: a.risk_level,
    p_late: a.p_late,
    p_late_basis: a.p_late_basis,
    rupees_at_risk_inr: a.rupees_at_risk_inr,
    recommended_actions: a.recommended_actions,
    explanation: a.explanation,
    rules_version: a.rules_version,
    trigger: a.trigger,
    created_at: a.created_at.toISOString(),
  };
}

/**
 * `redactLink`: the update link is a bearer credential that lets its holder write the order's missing fields as the
 * client. Viewers are read-only (BLUEPRINT §2), so they get neither the link nor the link inside the draft body
 * (security finding SEC-03).
 */
export function fixRequestOut(f: FixRequestDoc, opts: { redactLink?: boolean } = {}): FixRequest {
  const redact = !!(opts.redactLink && f.update_link);
  return {
    fix_request_id: f._id,
    order_id: f.order_id,
    missing_fields: f.missing_fields,
    draft: redact && f.draft ? { ...f.draft, body: f.draft.body.split(f.update_link!).join(UPDATE_LINK_REDACTED) } : f.draft,
    status: f.status,
    created_at: f.created_at.toISOString(),
    due_at: f.due_at.toISOString(),
    sent_at: iso(f.sent_at),
    sent_by: f.sent_by,
    sent_reason: f.sent_reason,
    update_link: redact ? null : f.update_link,
  };
}

export function notificationOut(n: NotificationDoc): Notification {
  return {
    notification_id: n._id,
    order_id: n.order_id,
    client_name: n.client_name,
    kind: 'delay',
    draft: n.draft,
    facts: n.facts,
    mode: n.mode,
    status: n.status,
    stale: n.stale,
    simulated: true,
    created_by: n.created_by,
    created_at: n.created_at.toISOString(),
    approved_by: n.approved_by,
    approved_at: iso(n.approved_at),
    sent_at: iso(n.sent_at),
    rejected_by: n.rejected_by,
    reject_reason: n.reject_reason,
  };
}

export const clientRef = (c: ClientDoc) => ({
  client_id: c._id,
  client_name: c.client_name,
  city: c.city,
  account_tier: c.account_tier,
  sla_penalty_clause: c.sla_penalty_clause,
  account_status: c.account_status,
});

const riskOut = (o: OrderDoc) =>
  o.risk
    ? {
        level: o.risk.level,
        p_late: o.risk.p_late,
        rupees_at_risk_inr: o.risk.rupees_at_risk_inr,
        causes: o.risk.causes,
        unknown_causes: o.risk.unknown_causes,
        rules_version: o.risk.rules_version,
        assessed_at: o.risk.assessed_at.toISOString(),
      }
    : null;

export function orderSummaryOut(o: OrderDoc): OrderSummary {
  return {
    order_id: o._id,
    client_id: o.client_id,
    client_name: o.client_name,
    channel: o.channel,
    received_at: o.received_at.toISOString(),
    pick_list_date: o.pick_list_date,
    promised_date: o.promised_date,
    status: o.status,
    demo_batch: o.demo_batch,
    destination_city: o.destination.city,
    risk: riskOut(o),
    missing_fields: o.missing_fields,
    fix_request: o.fix_request_summary ? { status: o.fix_request_summary.status, due_at: o.fix_request_summary.due_at.toISOString(), sent_at: iso(o.fix_request_summary.sent_at) } : null,
    pending_notification: o.pending_notification,
    commitment_type: o.commitment_type,
    carrier_ids: [...new Set(o.shipments.map((s) => s.carrier_id).filter((c): c is string => !!c))],
  };
}

/** Full order with current assessments, fix request (open, else latest) and notifications. */
export async function orderOut(o: OrderDoc, opts: { redactLinks?: boolean } = {}): Promise<Order> {
  const ids = [...o.shipments.map((s) => s.assessment_id).filter((x): x is string => !!x), ...(o.order_assessment_id ? [o.order_assessment_id] : [])];
  const [client, assessments, fr, notifications] = await Promise.all([
    cols.clients().findOne({ _id: o.client_id }),
    ids.length ? cols.assessments().find({ _id: { $in: ids } }).toArray() : Promise.resolve([] as RiskAssessmentDoc[]),
    cols.fixRequests().find({ order_id: o._id }).sort({ created_at: -1 }).limit(5).toArray(),
    cols.notifications().find({ order_id: o._id }).sort({ created_at: -1 }).toArray(),
  ]);
  const byId = new Map(assessments.map((a) => [a._id, assessmentOut(a)]));
  const fix = fr.find((f) => f.status === 'draft' || f.status === 'sent_simulated') ?? fr[0] ?? null;
  return {
    order_id: o._id,
    client: client ? clientRef(client) : { client_id: o.client_id, client_name: o.client_name, city: '', account_tier: '', sla_penalty_clause: o.client_clause_y, account_status: 'active' },
    channel: o.channel,
    external_ref: o.external_ref,
    parsed_email_id: o.parsed_email_id,
    demo_batch: o.demo_batch,
    received_at: o.received_at.toISOString(),
    pick_list_date: o.pick_list_date,
    promised_date: o.promised_date,
    eta_date: o.eta_date,
    commitment_type: o.commitment_type,
    destination: o.destination,
    address_status: o.address_status,
    address_reasons: o.address_reasons,
    line_items: o.line_items.map((l) => ({ ...l, sku_name: skuById(l.sku)?.name ?? null })),
    requested_carrier_id: o.requested_carrier_id as Order['requested_carrier_id'],
    missing_fields: o.missing_fields,
    field_provenance: o.field_provenance,
    warehouse_ranking: o.warehouse_ranking,
    allocation: { status: o.allocation.status, pending_reason: o.allocation.pending_reason, unfulfilled_line_nos: o.allocation.unfulfilled_line_nos, nearest_fulfils_all: o.allocation.nearest_fulfils_all, synthetic: true },
    shipments: o.shipments.map((s) => ({
      shipment_id: s.shipment_id,
      warehouse_id: s.warehouse_id,
      km: s.km,
      extra_transit_days: s.extra_transit_days,
      line_nos: s.line_nos,
      stock_out: s.stock_out,
      carrier_id: s.carrier_id as Order['shipments'][number]['carrier_id'],
      carrier_source: s.carrier_source,
      suggestion: s.suggestion as Order['shipments'][number]['suggestion'],
      assessment: s.assessment_id ? (byId.get(s.assessment_id) ?? null) : null,
    })),
    risk: riskOut(o),
    order_assessment: o.order_assessment_id ? (byId.get(o.order_assessment_id) ?? null) : null,
    status: o.status,
    version: o.version,
    pipeline: o.pipeline,
    fix_request: fix ? fixRequestOut(fix, { redactLink: opts.redactLinks }) : null,
    notifications: notifications.map(notificationOut),
    created_at: o.created_at.toISOString(),
    updated_at: o.updated_at.toISOString(),
  };
}
