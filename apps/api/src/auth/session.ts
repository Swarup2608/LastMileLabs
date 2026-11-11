// Staff session (BLUEPRINT §8 R-AUTH): jose HS256 JWT in the httpOnly `lml_session` cookie (8 h, no sliding renewal)
// plus a JS-readable `lml_csrf` double-submit token whose sha256 is bound into the session as the `csrf` claim.
import type { CookieOptions, Response } from 'express';
import { SignJWT, errors, jwtVerify } from 'jose';
import { CSRF_COOKIE, type Role, ROLES, SESSION_COOKIE, SESSION_TTL_SECONDS } from '../domain';
import { env } from '../config/env';
import { cols } from '../db/client';
import type { UserDoc } from '../db/types';
import { clock } from '../lib/clock';
import { randomToken, sha256, ulid } from '../lib/ids';

export const SESSION_AUD = 'staff-session';
const key = () => new TextEncoder().encode(env.SESSION_SECRET);

export interface SessionClaims {
  sub: string;
  email: string;
  name: string;
  role: Role;
  jti: string;
  csrf: string;
  iat: number;
  exp: number;
}

export async function signSession(user: Pick<UserDoc, '_id' | 'email' | 'name' | 'role'>) {
  const now = Math.floor(clock.now().getTime() / 1000);
  const csrfToken = randomToken(32);
  const jti = ulid(now * 1000);
  const exp = now + SESSION_TTL_SECONDS;
  const token = await new SignJWT({ email: user.email, name: user.name, role: user.role, csrf: sha256(csrfToken) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user._id)
    .setJti(jti)
    .setAudience(SESSION_AUD)
    .setIssuedAt(now)
    .setExpirationTime(exp)
    .sign(key());
  return { token, csrfToken, jti, iat: now, exp };
}

/** Signature, audience, expiry (against the injectable clock), claim shape and revocation. Null on any failure. */
export async function verifySession(token: string | undefined): Promise<SessionClaims | null> {
  if (!token || token.length > 4096) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { audience: SESSION_AUD, algorithms: ['HS256'], currentDate: clock.now() });
    const p = payload as Partial<SessionClaims>;
    if (!p.sub || !p.jti || !p.csrf || !p.email || typeof p.name !== 'string' || !p.role || !(ROLES as readonly string[]).includes(p.role)) return null;
    if (await cols.revokedSessions().findOne({ _id: p.jti }, { projection: { _id: 1 } })) return null;
    return p as SessionClaims;
  } catch (e) {
    if (e instanceof errors.JOSEError) return null;
    throw e;
  }
}

const base: CookieOptions = { secure: true, sameSite: 'lax', path: '/' };

export function setSessionCookies(res: Response, token: string, csrfToken: string): void {
  res.cookie(SESSION_COOKIE, token, { ...base, httpOnly: true, maxAge: SESSION_TTL_SECONDS * 1000 });
  res.cookie(CSRF_COOKIE, csrfToken, { ...base, httpOnly: false, maxAge: SESSION_TTL_SECONDS * 1000 });
}

export function clearSessionCookies(res: Response): void {
  // Max-Age=0 (not an Expires-in-the-past) so the header matches AT-33 literally.
  res.cookie(SESSION_COOKIE, '', { ...base, httpOnly: true, maxAge: 0 });
  res.cookie(CSRF_COOKIE, '', { ...base, httpOnly: false, maxAge: 0 });
}
