// login / logout / me (BLUEPRINT §8 R-AUTH). Every failure returns the same 401 body; unknown emails are compared
// against a dummy hash so timing does not reveal which accounts exist. Passwords are never logged or audited.
import bcrypt from 'bcryptjs';
import type { SessionUser } from '../domain';
import { cols } from '../db/client';
import { clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { randomToken, sha256 } from '../lib/ids';
import { BCRYPT_COST } from '../seed/users';
import { auditEntry, audit } from '../services/audit';
import type { StaffAuth } from '../middleware/auth';
import { signSession } from './session';

export const LOGIN_FAILED_MESSAGE = 'Email or password is incorrect';
// Cost-12 hash of a random secret nobody knows, made once per process; compared for unknown emails so the
// response time does not reveal whether an account exists.
let dummyHash: Promise<string> | null = null;
const dummy = () => (dummyHash ??= bcrypt.hash(randomToken(24), BCRYPT_COST));

const failed = () => new AppError('UNAUTHORIZED', LOGIN_FAILED_MESSAGE);

export async function login(email: string, password: string, requestId: string) {
  const user = await cols.users().findOne({ email });
  const ok = await bcrypt.compare(password, user?.password_hash ?? (await dummy()));
  if (!user || !ok) {
    await audit(
      auditEntry({ type: 'staff', role: null, user_id: null, email: null, name: null }, 'auth.login_failed', { type: 'user', id: user?._id ?? 'unknown' }, { after: { email_sha256: sha256(email) }, meta: { request_id: requestId } }),
    );
    throw failed();
  }
  const s = await signSession(user);
  const now = clock.now();
  await cols.users().updateOne({ _id: user._id }, { $set: { last_login_at: now } });
  await audit(auditEntry({ type: 'staff', role: user.role, user_id: user._id, email: user.email, name: user.name }, 'auth.login', { type: 'user', id: user._id }, { meta: { request_id: requestId } }));
  const data: SessionUser = { id: user._id, email: user.email, name: user.name, role: user.role, expires_at: new Date(s.exp * 1000).toISOString(), csrf_token: s.csrfToken };
  return { data, token: s.token, csrfToken: s.csrfToken };
}

export async function logout(a: StaffAuth, requestId: string): Promise<void> {
  const now = clock.now();
  await cols.revokedSessions().updateOne(
    { _id: a.jti },
    { $setOnInsert: { user_id: a.user_id, revoked_at: now, expires_at: new Date(a.exp * 1000) } },
    { upsert: true },
  );
  await audit(auditEntry({ type: 'staff', role: a.role, user_id: a.user_id, email: a.email, name: a.name }, 'auth.logout', { type: 'user', id: a.user_id }, { meta: { request_id: requestId } }));
}

export function me(a: StaffAuth): SessionUser {
  return { id: a.user_id, email: a.email, name: a.name, role: a.role, expires_at: new Date(a.exp * 1000).toISOString() };
}
