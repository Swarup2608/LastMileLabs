// Unauthenticated routes under /api/public/* (rate-limited). The headline carries aggregates only.
import { Router } from 'express';
import { type PublicHeadline, PublicUpdateSubmitSchema, UpdateTokenSchema } from '../domain';
import { AppError } from '../lib/errors';
import { requestId } from '../middleware/auth';
import { parse, send } from '../middleware/http';
import { headlineLimiter, publicUpdateLimiter } from '../middleware/rate-limit';
import { getHeadline } from '../services/insights';
import { describeToken, submitToken } from '../services/public-update';

export const publicRouter = Router();

const token = (v: unknown) => {
  const r = UpdateTokenSchema.safeParse(v);
  if (!r.success) throw new AppError('UNAUTHORIZED', 'This update link is not valid');
  return r.data;
};

publicRouter.get('/api/public/headline', headlineLimiter, async (req, res) => {
  const h = await getHeadline();
  res.set('Cache-Control', 'public, max-age=300');
  // explicit allow-list of aggregate fields (nothing else from the cache can leak onto the public route)
  const data: PublicHeadline = {
    period: h.period,
    deliveries: h.deliveries,
    late: h.late,
    late_rate: h.late_rate,
    route_deviation_share: h.route_deviation_share,
    upstream_four_share: h.upstream_four_share,
    measured: true,
    total_cost_inr: h.total_cost_inr,
    baseline_late_rate: h.baseline_late_rate,
    at_risk_revenue_inr: h.at_risk_revenue_inr,
    at_risk_clients: h.at_risk_clients,
    projected_upstream_fix_late_rate: h.projected_upstream_fix_late_rate,
    bad_lanes: h.bad_lanes?.map((b) => ({ carrier_id: b.carrier_id, region: b.region, clean_late_rate: b.clean_late_rate, fix_carrier_id: b.fix_carrier_id, fix_clean_late_rate: b.fix_clean_late_rate })),
  };
  await send(req, res, data, { meta: { synthetic: true } });
});

publicRouter.get('/api/public/update/:token', publicUpdateLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  await send(req, res, await describeToken(token(req.params.token)));
});

publicRouter.post('/api/public/update/:token', publicUpdateLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const t = token(req.params.token);
  const { values } = parse(PublicUpdateSubmitSchema, req.body);
  await send(req, res, await submitToken(t, values, requestId(req)));
});
