// Authentication and authorization (BLUEPRINT §2 permissions matrix, §8 R-AUTH). Deny by default: every staff route
// declares its minimum role with requireRole(); the bearer intake token is accepted only where allowIntake is set
// (createOrder). Order of checks: 401 (no/invalid session) → 403 CSRF_INVALID (cookie mutation) → 403 FORBIDDEN (role).
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { type Actor, CSRF_COOKIE, type Role, SESSION_COOKIE, roleAtLeast } from '../domain';
import { verifySession } from '../auth/session';
import { env } from '../config/env';
import { AppError, forbidden, unauthorized } from '../lib/errors';
import { safeEqual, sha256 } from '../lib/ids';
import { INTEGRATION_ACTOR } from '../services/audit';

export interface StaffAuth {
  kind: 'staff';
  user_id: string;
  email: string;
  name: string;
  role: Role;
  jti: string;
  csrf_hash: string;
  exp: number;
}
export interface IntegrationAuth {
  kind: 'integration';
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: StaffAuth | IntegrationAuth;
    }
  }
}

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

export function actorOf(req: Request): Actor {
  const a = req.auth;
  if (!a) throw unauthorized();
  if (a.kind === 'integration') return INTEGRATION_ACTOR;
  return { type: 'staff', role: a.role, user_id: a.user_id, email: a.email, name: a.name };
}

/** Request id assigned by pino-http (also echoed in X-Request-Id and meta.request_id). */
export const requestId = (req: Request): string => String((req as unknown as { id?: unknown }).id ?? '');

function bearer(req: Request): string | null {
  const h = req.headers.authorization;
  if (typeof h !== 'string') return null;
  const m = /^Bearer\s+(\S+)$/i.exec(h.trim());
  return m ? m[1] : null;
}

async function loadSession(req: Request): Promise<StaffAuth | null> {
  const token = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
  const c = await verifySession(token);
  if (!c) return null;
  return { kind: 'staff', user_id: c.sub, email: c.email, name: c.name, role: c.role, jti: c.jti, csrf_hash: c.csrf, exp: c.exp };
}

/** Double-submit check bound to the session: header = cookie, and sha256(header) = session `csrf` claim. */
function csrfOk(req: Request, s: StaffAuth): boolean {
  const header = req.get('X-CSRF-Token');
  const cookie = (req.cookies as Record<string, string> | undefined)?.[CSRF_COOKIE];
  if (!header || !cookie) return false;
  const sameAsCookie = safeEqual(header, cookie);
  const bound = safeEqual(sha256(header), s.csrf_hash);
  return sameAsCookie && bound;
}

export function requireRole(min: Role, opts: { allowIntake?: boolean } = {}): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const session = await loadSession(req);
    if (session) {
      if (MUTATING.has(req.method) && !csrfOk(req, session)) throw new AppError('CSRF_INVALID', 'Missing or invalid CSRF token');
      if (!roleAtLeast(session.role, min)) throw forbidden();
      req.auth = session;
      return next();
    }
    const token = bearer(req);
    if (opts.allowIntake && token && safeEqual(token, env.INTAKE_API_TOKEN)) {
      req.auth = { kind: 'integration' };
      return next();
    }
    throw unauthorized();
  };
}

/** Session-only routes that every staff role may call (getMe, logout). */
export const requireSession = requireRole('viewer');
