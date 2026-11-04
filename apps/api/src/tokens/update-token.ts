// Client update-link tokens (STACK "Auth (client update link)"): jose HS256, aud=order-update, single use via jti.
import { SignJWT, errors, jwtVerify } from 'jose';
import { env } from '../config/env';
import { cols } from '../db/client';
import { AppError } from '../lib/errors';
import { ulid } from '../lib/ids';
import { clock } from '../lib/clock';

const key = () => new TextEncoder().encode(env.UPDATE_TOKEN_SECRET);
export const UPDATE_AUD = 'order-update';

export async function mintUpdateToken(orderId: string, fixRequestId: string, fields: string[], ttlHours: number) {
  const now = clock.now();
  const jti = ulid(now.getTime());
  const exp = new Date(now.getTime() + ttlHours * 3600_000);
  const token = await new SignJWT({ fields })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(orderId)
    .setJti(jti)
    .setAudience(UPDATE_AUD)
    .setIssuedAt(Math.floor(now.getTime() / 1000))
    .setExpirationTime(Math.floor(exp.getTime() / 1000))
    .sign(key());
  await cols.updateTokens().insertOne({ _id: jti, order_id: orderId, fix_request_id: fixRequestId, fields, issued_at: now, expires_at: exp, used_at: null, revoked_at: null });
  return { token, jti, expires_at: exp, link: `${env.PUBLIC_WEB_URL.replace(/\/+$/, '')}/update/${token}` };
}

/** Verify signature/aud/exp, then the jti record. 401 UNAUTHORIZED / 401 TOKEN_EXPIRED / 410 TOKEN_USED. */
export async function verifyUpdateToken(token: string) {
  let payload;
  try {
    ({ payload } = await jwtVerify(token, key(), { audience: UPDATE_AUD, algorithms: ['HS256'], currentDate: clock.now() }));
  } catch (e) {
    if (e instanceof errors.JWTExpired) throw new AppError('TOKEN_EXPIRED', 'This update link has expired');
    throw new AppError('UNAUTHORIZED', 'This update link is not valid');
  }
  const rec = payload.jti ? await cols.updateTokens().findOne({ _id: payload.jti }) : null;
  if (!rec || rec.order_id !== payload.sub) throw new AppError('UNAUTHORIZED', 'This update link is not valid');
  if (rec.used_at) throw new AppError('TOKEN_USED', 'This update link has already been used');
  if (rec.revoked_at) throw new AppError('UNAUTHORIZED', 'This update link is no longer valid');
  return rec;
}

export async function revokeTokensForOrder(orderId: string, now = clock.now()): Promise<void> {
  await cols.updateTokens().updateMany({ order_id: orderId, used_at: null, revoked_at: null }, { $set: { revoked_at: now } });
}
