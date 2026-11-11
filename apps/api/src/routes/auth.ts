import { type Request, type Response, Router } from 'express';
import { LoginInputSchema } from '../domain';
import { clearSessionCookies, setSessionCookies } from '../auth/session';
import { login, logout, me } from '../auth/service';
import { env } from '../config/env';
import { AppError } from '../lib/errors';
import { type StaffAuth, requestId, requireSession } from '../middleware/auth';
import { parse, send } from '../middleware/http';
import { loginEmailLimiter, loginIpLimiter } from '../middleware/rate-limit';

export const authRouter = Router();

/** Login-CSRF guard: a browser always sends Origin on a cross-site POST; it must be an allowed web origin. */
function originGuard(req: Request, _res: Response, next: () => void) {
  const origin = req.get('Origin');
  if (origin !== undefined && !env.CORS_ORIGIN.includes(origin)) throw new AppError('CSRF_INVALID', 'Login is only accepted from the Control Tower web app');
  next();
}

authRouter.post('/api/auth/login', loginIpLimiter, originGuard, loginEmailLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const input = parse(LoginInputSchema, req.body);
  const r = await login(input.email, input.password, requestId(req));
  setSessionCookies(res, r.token, r.csrfToken);
  await send(req, res, r.data);
});

authRouter.post('/api/auth/logout', requireSession, async (req, res) => {
  await logout(req.auth as StaffAuth, requestId(req));
  clearSessionCookies(res);
  res.set('Cache-Control', 'no-store').status(204).end();
});

authRouter.get('/api/auth/me', requireSession, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  await send(req, res, me(req.auth as StaffAuth));
});
