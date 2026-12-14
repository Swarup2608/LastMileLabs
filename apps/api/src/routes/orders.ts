// Orders, review actions, notifications and the simulated inbox. Controllers only authorize, parse and call services.
import { type Request, Router } from 'express';
import {
  DiscardInputSchema,
  EmailOrderInputSchema,
  InboundReplyInputSchema,
  type ListOrdersQuery,
  ListNotificationsQuerySchema,
  ListOrdersQuerySchema,
  NotificationIdSchema,
  NotificationPatchSchema,
  OrderFieldsPatchSchema,
  OrderIdSchema,
  RejectInputSchema,
  SetCarrierInputSchema,
  ShipmentIdSchema,
  StructuredOrderInputSchema,
  roleAtLeast,
} from '../domain';
import { cols } from '../db/client';
import type { RiskAssessmentDoc } from '../db/types';
import { notFound } from '../lib/errors';
import { actorOf, requestId, requireRole } from '../middleware/auth';
import { emptyBody, parse, pathId, send } from '../middleware/http';
import { emailIntakeLimiter } from '../middleware/rate-limit';
import { sendNow } from '../services/fix-requests';
import { simulateInboundReply } from '../services/inbox';
import { approve, createManualDraft, listNotifications, reject, updateDraft } from '../services/notifications';
import { createFromEmail, createStructured, discardOrder, listOrders, loadOrder, rerunOrder, setShipmentCarrier, updateFields } from '../services/orders';
import { assessmentOut, fixRequestOut, notificationOut, orderOut, orderSummaryOut } from '../services/serialize';

export const ordersRouter = Router();
const orderId = (v: unknown) => pathId(OrderIdSchema, v, 'Order');
const ntfId = (v: unknown) => pathId(NotificationIdSchema, v, 'Notification');
/** Only cs_agent/admin sessions may see update links (viewer and the intake integration cannot act as the client). */
const redactLinks = (req: Request) => !(req.auth?.kind === 'staff' && roleAtLeast(req.auth.role, 'cs_agent'));

ordersRouter.post('/api/orders', requireRole('cs_agent', { allowIntake: true }), async (req, res) => {
  const input = parse(StructuredOrderInputSchema, req.body);
  const r = await createStructured(input, actorOf(req), requestId(req));
  await send(req, res, await orderOut(r.order, { redactLinks: redactLinks(req) }), { status: r.duplicate ? 200 : 201, meta: { duplicate: r.duplicate, synthetic: true } });
});

ordersRouter.get('/api/orders', requireRole('viewer'), async (req, res) => {
  parse(ListOrdersQuerySchema, req.query, 'query'); // 400 with details; the service re-parses for defaults
  const r = await listOrders(req.query as ListOrdersQuery);
  await send(req, res, r.items.map(orderSummaryOut), { meta: { page: r.page, page_size: r.page_size, total: r.total, projected: true, synthetic: r.items.some((o) => o.demo_batch) } });
});

ordersRouter.post('/api/orders/email', requireRole('cs_agent'), emailIntakeLimiter, async (req, res) => {
  const input = parse(EmailOrderInputSchema, req.body);
  const r = await createFromEmail(input, actorOf(req), requestId(req));
  const pe = r.parsedEmail;
  await send(
    req,
    res,
    {
      parsed_email: {
        parsed_email_id: pe._id,
        status: pe.status,
        parsed: pe.parsed_json,
        field_confidence: pe.field_confidence,
        missing_fields: pe.missing_fields,
        dropped_by_no_invention_check: pe.dropped_by_no_invention_check,
        injection_flags: pe.injection_flags,
        mode: pe.mode,
      },
      order: await orderOut(r.order),
    },
    { status: r.duplicate ? 200 : 201, llm_mode: pe.mode, meta: { duplicate: r.duplicate, synthetic: true } },
  );
});

ordersRouter.get('/api/orders/:id', requireRole('viewer'), async (req, res) => {
  const o = await loadOrder(orderId(req.params.id));
  await send(req, res, await orderOut(o, { redactLinks: redactLinks(req) }), { meta: { synthetic: true, projected: true } });
});

ordersRouter.get('/api/orders/:id/risk', requireRole('viewer'), async (req, res) => {
  const o = await loadOrder(orderId(req.params.id));
  const ids = [...o.shipments.map((s) => s.assessment_id).filter((x): x is string => !!x), ...(o.order_assessment_id ? [o.order_assessment_id] : [])];
  const list: RiskAssessmentDoc[] = ids.length ? await cols.assessments().find({ _id: { $in: ids } }).toArray() : [];
  list.sort((a, b) => ids.indexOf(a._id) - ids.indexOf(b._id));
  const risk = o.risk
    ? { level: o.risk.level, p_late: o.risk.p_late, rupees_at_risk_inr: o.risk.rupees_at_risk_inr, causes: o.risk.causes, unknown_causes: o.risk.unknown_causes, rules_version: o.risk.rules_version, assessed_at: o.risk.assessed_at.toISOString() }
    : null;
  if (!risk) throw notFound(`Risk for order ${o._id}`);
  await send(req, res, { order_id: o._id, risk, assessments: list.map(assessmentOut) }, { meta: { projected: true } });
});

ordersRouter.patch('/api/orders/:id/fields', requireRole('cs_agent'), async (req, res) => {
  const id = orderId(req.params.id);
  const patch = parse(OrderFieldsPatchSchema, req.body);
  await send(req, res, await orderOut(await updateFields(id, patch, actorOf(req), requestId(req))));
});

ordersRouter.post('/api/orders/:id/discard', requireRole('cs_agent'), async (req, res) => {
  const id = orderId(req.params.id);
  const { reason } = parse(DiscardInputSchema, req.body);
  await send(req, res, await orderOut(await discardOrder(id, reason, actorOf(req), requestId(req))));
});

ordersRouter.post('/api/orders/:id/rerun', requireRole('cs_agent'), async (req, res) => {
  const id = orderId(req.params.id);
  parse(emptyBody, req.body);
  await send(req, res, await orderOut(await rerunOrder(id, actorOf(req), requestId(req))));
});

ordersRouter.post('/api/orders/:id/shipments/:shipment_id/carrier', requireRole('cs_agent'), async (req, res) => {
  const id = orderId(req.params.id);
  const sid = pathId(ShipmentIdSchema, req.params.shipment_id, 'Shipment');
  const input = parse(SetCarrierInputSchema, req.body);
  await send(req, res, await orderOut(await setShipmentCarrier(id, sid, input, actorOf(req), requestId(req))));
});

ordersRouter.post('/api/orders/:id/fix-request/send', requireRole('cs_agent'), async (req, res) => {
  const id = orderId(req.params.id);
  parse(emptyBody, req.body);
  await send(req, res, fixRequestOut(await sendNow(id, actorOf(req), requestId(req))));
});

ordersRouter.post('/api/orders/:id/notifications', requireRole('cs_agent'), async (req, res) => {
  const id = orderId(req.params.id);
  parse(emptyBody, req.body);
  const n = await createManualDraft(id, actorOf(req), requestId(req));
  await send(req, res, notificationOut(n), { status: 201, llm_mode: n.mode });
});

ordersRouter.get('/api/notifications', requireRole('viewer'), async (req, res) => {
  const q = parse(ListNotificationsQuerySchema, req.query, 'query');
  const page = q.page as number;
  const page_size = q.page_size as number;
  const r = await listNotifications({ status: q.status, page, page_size });
  await send(req, res, r.items.map(notificationOut), { meta: { page, page_size, total: r.total } });
});

ordersRouter.patch('/api/notifications/:id', requireRole('cs_agent'), async (req, res) => {
  const id = ntfId(req.params.id);
  const patch = parse(NotificationPatchSchema, req.body);
  await send(req, res, notificationOut(await updateDraft(id, patch, actorOf(req), requestId(req))));
});

ordersRouter.post('/api/notifications/:id/approve', requireRole('cs_agent'), async (req, res) => {
  const id = ntfId(req.params.id);
  parse(emptyBody, req.body);
  await send(req, res, notificationOut(await approve(id, actorOf(req), requestId(req))));
});

ordersRouter.post('/api/notifications/:id/reject', requireRole('cs_agent'), async (req, res) => {
  const id = ntfId(req.params.id);
  const { reason } = parse(RejectInputSchema, req.body);
  await send(req, res, notificationOut(await reject(id, reason, actorOf(req), requestId(req))));
});

ordersRouter.post('/api/inbox/simulate', requireRole('cs_agent'), async (req, res) => {
  const input = parse(InboundReplyInputSchema, req.body);
  const r = await simulateInboundReply(input, actorOf(req), requestId(req));
  await send(req, res, { order_id: r.order._id, filled_fields: r.filled, still_missing: r.order.missing_fields, order: await orderOut(r.order) });
});
