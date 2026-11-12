import { Router } from 'express';
import { TickInputSchema } from '../domain';
import { env } from '../config/env';
import { clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import { safeEqual } from '../lib/ids';
import { parse, send } from '../middleware/http';
import { healthLimiter, tickLimiter } from '../middleware/rate-limit';
import { health, tick } from '../services/system';

export const systemRouter = Router();

// `/health` is an infrastructure alias (Render / Docker health checks) with the same body; `/api/health` is the
// contract route (getHealth).
systemRouter.get(['/api/health', '/health'], healthLimiter, async (req, res) => {
  const h = await health();
  if (!h.ok) {
    res.status(503).json({ error: { code: 'INTERNAL', message: 'Database unreachable', details: h.data } });
    return;
  }
  await send(req, res, h.data, { meta: { rules_version: h.data.rules_version } });
});

/** cron-job.org every 5 min. `now` is honoured only with ALLOW_CLOCK_OVERRIDE (tests); otherwise ignored. */
systemRouter.post('/api/internal/tick', tickLimiter, async (req, res) => {
  if (!safeEqual(req.get('X-Tick-Secret'), env.TICK_SECRET)) throw new AppError('UNAUTHORIZED', 'Missing or invalid X-Tick-Secret');
  const input = parse(TickInputSchema, req.body ?? {});
  const now = input.now && env.ALLOW_CLOCK_OVERRIDE ? new Date(input.now) : clock.now();
  await send(req, res, await tick(now));
});
