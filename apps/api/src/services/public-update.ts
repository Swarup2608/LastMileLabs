// Client update link (AT-19): describe returns only the order reference, client name and the token's fields;
// submit validates first (a 400 does not consume the token), then claims the token atomically (single use),
// applies the values and re-runs the pipeline as actor `client`.
import { cols } from '../db/client';
import { clock } from '../lib/clock';
import { AppError, notFound } from '../lib/errors';
import { verifyUpdateToken } from '../tokens/update-token';
import { CLIENT_ACTOR, auditEntry } from './audit';
import { reprocess } from './orders';
import { type ReplyValue, type ValueIssue, applyValues, formFields, validateValue } from './replies';

export async function describeToken(token: string) {
  const rec = await verifyUpdateToken(token);
  const o = await cols.orders().findOne({ _id: rec.order_id });
  if (!o) throw new AppError('UNAUTHORIZED', 'This update link is not valid');
  return { order_ref: o._id, client_name: o.client_name, fields: formFields(o, rec.fields), expires_at: rec.expires_at.toISOString() };
}

export async function submitToken(token: string, values: Record<string, ReplyValue>, requestId?: string) {
  const rec = await verifyUpdateToken(token);
  const o = await cols.orders().findOne({ _id: rec.order_id });
  if (!o) throw notFound('Order');
  const issues: ValueIssue[] = [];
  const accepted: Record<string, ReplyValue> = {};
  for (const [path, raw] of Object.entries(values)) {
    if (!rec.fields.includes(path)) {
      issues.push({ path: `values.${path}`, message: 'This field is not part of this update link' });
      continue;
    }
    if (!o.missing_fields.includes(path)) continue; // already filled by another path since the link was sent
    const v = validateValue(path, raw);
    if ('issue' in v) issues.push({ path: `values.${path}`, message: v.issue });
    else accepted[path] = v.value;
  }
  if (issues.length) throw new AppError('VALIDATION_ERROR', 'Some values are not valid', issues);
  if (!Object.keys(values).length) throw new AppError('VALIDATION_ERROR', 'Provide at least one value', [{ path: 'values', message: 'empty' }]);
  const now = clock.now();
  const claimed = await cols.updateTokens().findOneAndUpdate({ _id: rec._id, used_at: null, revoked_at: null }, { $set: { used_at: now } });
  if (!claimed) throw new AppError('TOKEN_USED', 'This update link has already been used');
  const audits = [
    auditEntry(CLIENT_ACTOR, 'update_token.used', { type: 'update_token', id: rec._id }, { after: { accepted_fields: Object.keys(accepted) }, meta: { request_id: requestId } }),
    auditEntry(CLIENT_ACTOR, 'order.client_updated', { type: 'order', id: o._id }, { before: Object.fromEntries(Object.keys(accepted).map((k) => [k, null])), after: accepted, reason: 'update_link', meta: { request_id: requestId } }),
  ];
  let updated;
  try {
    updated = Object.keys(accepted).length ? await reprocess(applyValues(o, accepted, 'client'), CLIENT_ACTOR, 'client_update', requestId, undefined, audits) : (await cols.audit().insertMany(audits), o);
  } catch (e) {
    // e.g. a 409 because staff changed the order at the same moment: the values were not applied, so the link must stay usable
    await cols.updateTokens().updateOne({ _id: rec._id, used_at: now, revoked_at: null }, { $set: { used_at: null } });
    throw e;
  }
  return { order_ref: o._id, accepted_fields: Object.keys(accepted), still_missing: updated.missing_fields };
}
