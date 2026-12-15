// R-NOTIFY (BLUEPRINT §8, AT-10, AT-22). Drafts are created by the pipeline (HIGH) or manually by CS; the ONLY code
// path that sets `approved` or `sent` is approve() below, called from approveNotification by a cs_agent/admin
// session. The Mongo validator independently rejects approved/sent without a staff approver.
import { type Actor, roleAtLeast } from '../domain';
import { draftNotification } from '../agents/notification';
import { cols } from '../db/client';
import type { NotificationDoc } from '../db/types';
import { clock } from '../lib/clock';
import { AppError, conflict, forbidden, notFound } from '../lib/errors';
import { prefixedId } from '../lib/ids';
import { audit, auditEntry } from './audit';
import { draftFactsChanged } from './pipeline';

export async function listNotifications(q: { status?: NotificationDoc['status']; page: number; page_size: number }) {
  const filter = q.status ? { status: q.status } : {};
  const [items, total] = await Promise.all([
    cols.notifications().find(filter).sort({ created_at: -1, _id: -1 }).skip((q.page - 1) * q.page_size).limit(q.page_size).toArray(),
    cols.notifications().countDocuments(filter),
  ]);
  return { items, total };
}

async function load(id: string): Promise<NotificationDoc> {
  const n = await cols.notifications().findOne({ _id: id });
  if (!n) throw notFound(`Notification ${id}`);
  return n;
}

async function setPending(orderId: string, now: Date): Promise<void> {
  const open = await cols.notifications().countDocuments({ order_id: orderId, status: 'draft' });
  await cols.orders().updateOne({ _id: orderId }, { $set: { pending_notification: open > 0, updated_at: now }, $inc: { version: 1 } });
}

/** Manual draft (MEDIUM orders, or HIGH after a rejection). One open draft per order. */
export async function createManualDraft(orderId: string, actor: Actor, requestId?: string): Promise<NotificationDoc> {
  const o = await cols.orders().findOne({ _id: orderId });
  if (!o) throw notFound(`Order ${orderId}`);
  if (o.status === 'needs_review') throw new AppError('NEEDS_REVIEW', 'Complete the order before drafting a delay notification');
  if (o.status !== 'scored' || !o.risk) throw conflict(`A delay notification needs a scored order (status is ${o.status})`);
  const relevant = o.risk.level !== 'LOW' || (!!o.eta_date && !!o.promised_date && o.eta_date > o.promised_date);
  if (!relevant) throw conflict('The order is LOW risk and on time; no delay notification is needed');
  if (await cols.notifications().findOne({ order_id: orderId, status: 'draft' })) throw conflict('This order already has an open draft');
  const now = clock.now();
  const facts = { causes: o.risk.causes, promised_date: o.promised_date, eta_date: o.eta_date, risk_level: o.risk.level };
  const d = await draftNotification({ order_id: o._id, client_name: o.client_name, ...facts }, true);
  const doc: NotificationDoc = {
    _id: prefixedId('NTF'),
    order_id: o._id,
    client_name: o.client_name,
    kind: 'delay',
    draft: { subject: d.subject, body: d.body },
    facts,
    mode: d.mode,
    status: 'draft',
    stale: false,
    created_by: actor,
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
  try {
    await cols.notifications().insertOne(doc);
  } catch (e) {
    if ((e as { code?: number }).code === 11000) throw conflict('This order already has an open draft');
    throw e;
  }
  await setPending(o._id, now);
  await audit(auditEntry(actor, 'notification.drafted', { type: 'notification', id: doc._id }, { after: { status: 'draft', order_id: o._id, mode: d.mode }, meta: { request_id: requestId } }));
  return doc;
}

export async function updateDraft(id: string, patch: { subject?: string; body?: string }, actor: Actor, requestId?: string): Promise<NotificationDoc> {
  const n = await load(id);
  if (n.status !== 'draft') throw conflict(`Only drafts can be edited (status is ${n.status})`);
  const now = clock.now();
  const set: Record<string, unknown> = {};
  if (patch.subject !== undefined) set['draft.subject'] = patch.subject;
  if (patch.body !== undefined) set['draft.body'] = patch.body;
  const res = await cols.notifications().findOneAndUpdate({ _id: id, status: 'draft' }, { $set: set, $push: { edits: { by: actor, at: now } } }, { returnDocument: 'after' });
  if (!res) throw conflict('The draft changed state; reload');
  await audit(auditEntry(actor, 'notification.edited', { type: 'notification', id }, { before: n.draft, after: res.draft, meta: { request_id: requestId } }));
  return res;
}

/** draft → approved → sent (simulated) in one request; both transitions audited with the session approver. */
export async function approve(id: string, actor: Actor, requestId?: string): Promise<NotificationDoc> {
  if (actor.type !== 'staff' || !roleAtLeast(actor.role, 'cs_agent') || !actor.user_id || !actor.email) throw forbidden();
  const n = await load(id);
  if (n.status !== 'draft') throw conflict(`Only drafts can be approved (status is ${n.status})`);
  const order = await cols.orders().findOne({ _id: n.order_id }, { projection: { status: 1, risk: 1, promised_date: 1, eta_date: 1 } });
  if (order?.status === 'needs_review') throw new AppError('NEEDS_REVIEW', 'The order is in needs_review; complete it before notifying the client');
  // A stale draft describes facts that no longer hold (e.g. a cause that was removed by a carrier switch): it must be
  // redrafted from the current facts, never sent as is (G5). Also re-check against the live order in case the flag
  // was not set (defence in depth), and persist the flag so the Approvals screen shows it.
  const changed = order?.risk ? draftFactsChanged(n.facts, { causes: order.risk.causes, promised_date: order.promised_date, eta_date: order.eta_date, risk_level: order.risk.level }) : [];
  if (n.stale || changed.length) {
    if (!n.stale) await cols.notifications().updateOne({ _id: id, status: 'draft' }, { $set: { stale: true } });
    throw conflict('This draft is stale: the order was re-scored after it was written. Redraft it from the current facts before approving.', { reason: 'STALE_DRAFT', changed });
  }
  const approvedAt = clock.now();
  const approver: Actor = { type: 'staff', role: actor.role, user_id: actor.user_id, email: actor.email, name: actor.name ?? null };
  const approved = await cols.notifications().findOneAndUpdate(
    { _id: id, status: 'draft', stale: false },
    { $set: { status: 'approved', approved_by: approver, approved_at: approvedAt } },
    { returnDocument: 'after' },
  );
  if (!approved) throw conflict('The draft changed state; reload');
  const meta = { request_id: requestId };
  await audit(auditEntry(approver, 'notification.approved', { type: 'notification', id }, { before: { status: 'draft' }, after: { status: 'approved', stale: n.stale }, meta, ts: approvedAt }));
  const sentAt = clock.now();
  const sent = await cols.notifications().findOneAndUpdate({ _id: id, status: 'approved' }, { $set: { status: 'sent', sent_at: sentAt } }, { returnDocument: 'after' });
  await audit(auditEntry(approver, 'notification.sent', { type: 'notification', id }, { before: { status: 'approved' }, after: { status: 'sent', simulated: true, to: `client:${n.order_id} (simulated)` }, meta, ts: sentAt }));
  await setPending(n.order_id, sentAt);
  return sent ?? approved;
}

export async function reject(id: string, reason: string, actor: Actor, requestId?: string): Promise<NotificationDoc> {
  const n = await load(id);
  if (n.status !== 'draft') throw conflict(`Only drafts can be rejected (status is ${n.status})`);
  const now = clock.now();
  const res = await cols.notifications().findOneAndUpdate(
    { _id: id, status: 'draft' },
    { $set: { status: 'rejected', rejected_by: actor, rejected_at: now, reject_reason: reason } },
    { returnDocument: 'after' },
  );
  if (!res) throw conflict('The draft changed state; reload');
  await audit(auditEntry(actor, 'notification.rejected', { type: 'notification', id }, { before: { status: 'draft' }, after: { status: 'rejected' }, reason, meta: { request_id: requestId } }));
  await setPending(n.order_id, now);
  return res;
}
