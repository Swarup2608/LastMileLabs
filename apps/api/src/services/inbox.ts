// Simulated inbound client reply (D-10, AT-20): matched by the ORD-… reference in the subject; only the order's
// current missing_fields are extracted (rule-based, with the no-invention check) and invalid values are ignored.
import type { Actor } from '../domain';
import { extractForPaths } from '../agents/intake';
import { cols } from '../db/client';
import type { OrderDoc } from '../db/types';
import { AppError, conflict } from '../lib/errors';
import { sha256 } from '../lib/ids';
import { CLIENT_ACTOR, auditEntry } from './audit';
import { reprocess } from './orders';
import { type ReplyValue, applyValues, validateValue } from './replies';

const REF_RE = /\bORD-\d{8}-\d{4,}\b/; // contract 1.2.0 OrderId (#9)

export async function simulateInboundReply(input: { from?: string; subject: string; body: string }, staff: Actor, requestId?: string): Promise<{ order: OrderDoc; filled: string[] }> {
  const ref = REF_RE.exec(input.subject)?.[0];
  if (!ref) throw new AppError('NOT_FOUND', 'No order reference found in the subject');
  const o = await cols.orders().findOne({ _id: ref });
  if (!o) throw new AppError('NOT_FOUND', `Order ${ref} not found`);
  if (o.status !== 'needs_review') throw conflict(`Order ${ref} is not waiting for client information (status is ${o.status})`);
  const extracted = await extractForPaths(input.body, o.missing_fields);
  const accepted: Record<string, ReplyValue> = {};
  for (const [path, raw] of Object.entries(extracted)) {
    const v = validateValue(path, raw);
    if ('value' in v) accepted[path] = v.value;
  }
  const filled = Object.keys(accepted);
  const matched = auditEntry(staff, 'inbound.matched', { type: 'order', id: o._id }, {
    after: { filled_fields: filled, from_sha256: input.from ? sha256(input.from.trim().toLowerCase()) : null },
    reason: 'subject reference',
    meta: { request_id: requestId },
  });
  if (!filled.length) {
    await cols.audit().insertOne(matched);
    return { order: o, filled };
  }
  const applied = auditEntry(CLIENT_ACTOR, 'order.client_updated', { type: 'order', id: o._id }, { after: accepted, reason: 'inbound_reply', meta: { request_id: requestId } });
  const order = await reprocess(applyValues(o, accepted, 'client'), CLIENT_ACTOR, 'client_update', requestId, undefined, [matched, applied]);
  return { order, filled };
}
