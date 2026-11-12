// R-FIX: send the address-fix request (manual or timeout). The claim is one atomic findOneAndUpdate on
// status=draft, so double triggers (sweep, BullMQ, tick, manual) can never send twice.
import { type Actor, fixRequestDraft } from '../domain';
import { cols } from '../db/client';
import type { FixRequestDoc } from '../db/types';
import { clock } from '../lib/clock';
import { AppError, conflict, notFound } from '../lib/errors';
import { mintUpdateToken } from '../tokens/update-token';
import { SYSTEM_ACTOR, audit, auditEntry } from './audit';
import { refData } from './refdata';

async function finishSend(fr: FixRequestDoc, actor: Actor, reason: 'manual' | 'timeout', now: Date, requestId?: string): Promise<FixRequestDoc> {
  const { rules } = await refData();
  const t = await mintUpdateToken(fr.order_id, fr._id, fr.missing_fields, rules.update_token_ttl_hours, now);
  const draft = fixRequestDraft(fr.order_id, fr.missing_fields, rules.update_token_ttl_hours, t.link);
  const updated = await cols.fixRequests().findOneAndUpdate({ _id: fr._id }, { $set: { token_jti: t.jti, update_link: t.link, draft } }, { returnDocument: 'after' });
  await cols.orders().updateOne(
    { _id: fr.order_id },
    { $set: { fix_request_summary: { fix_request_id: fr._id, status: 'sent_simulated', due_at: fr.due_at, sent_at: now }, fix_due_at: null, updated_at: now }, $inc: { version: 1 } },
  );
  await audit(
    auditEntry(actor, 'fix_request.sent', { type: 'fix_request', id: fr._id }, { before: { status: 'draft' }, after: { status: 'sent_simulated', to: fr.to }, reason, meta: { request_id: requestId, due_at: fr.due_at, processed_at: now } }),
    auditEntry(actor, 'fix_request.sent', { type: 'order', id: fr.order_id }, { after: { fix_request_id: fr._id, missing_fields: fr.missing_fields }, reason, meta: { request_id: requestId, due_at: fr.due_at, processed_at: now } }),
  );
  return updated!;
}

/**
 * The claim flips the request to sent_simulated before the link is minted. If minting or the follow-up writes fail,
 * release the claim so the request is a retryable draft again (otherwise it would be "sent" with no link, forever).
 */
async function finishOrRelease(fr: FixRequestDoc, actor: Actor, reason: 'manual' | 'timeout', now: Date, requestId?: string): Promise<FixRequestDoc> {
  try {
    return await finishSend(fr, actor, reason, now, requestId);
  } catch (e) {
    await cols.fixRequests().updateOne(
      { _id: fr._id, status: 'sent_simulated', update_link: null },
      { $set: { status: 'draft', sent_at: null, sent_by: null, sent_reason: null, processed_at: null } },
    );
    throw e;
  }
}

/** Timeout path (sweeper / BullMQ worker): claim one due draft atomically. Demo orders are skipped (R-DEMO). */
export async function claimAndSendDue(id: string | null, now: Date): Promise<FixRequestDoc | null> {
  const filter = { status: 'draft' as const, due_at: { $lte: now }, demo_batch: { $ne: true }, ...(id ? { _id: id } : {}) };
  const claimed = await cols.fixRequests().findOneAndUpdate(
    filter,
    { $set: { status: 'sent_simulated', sent_at: now, sent_by: SYSTEM_ACTOR, sent_reason: 'timeout', processed_at: now } },
    { sort: { due_at: 1 }, returnDocument: 'after' },
  );
  if (!claimed) return null;
  return finishOrRelease(claimed, SYSTEM_ACTOR, 'timeout', now);
}

/** Manual "send now" by CS. */
export async function sendNow(orderId: string, actor: Actor, requestId?: string): Promise<FixRequestDoc> {
  const order = await cols.orders().findOne({ _id: orderId }, { projection: { _id: 1, status: 1 } });
  if (!order) throw notFound('Order');
  const now = clock.now();
  const claimed = await cols.fixRequests().findOneAndUpdate(
    { order_id: orderId, status: 'draft' },
    { $set: { status: 'sent_simulated', sent_at: now, sent_by: actor, sent_reason: 'manual', processed_at: now } },
    { returnDocument: 'after' },
  );
  if (!claimed) {
    const open = await cols.fixRequests().findOne({ order_id: orderId, status: 'sent_simulated' });
    if (open) throw conflict('The fix request has already been sent', { status: open.status });
    throw new AppError('CONFLICT', 'This order has no draft fix request');
  }
  return finishOrRelease(claimed, actor, 'manual', now, requestId);
}

export async function sweepDue(now: Date): Promise<number> {
  let sent = 0;
  for (let i = 0; i < 500; i++) {
    const fr = await claimAndSendDue(null, now);
    if (!fr) break;
    sent++;
  }
  return sent;
}
