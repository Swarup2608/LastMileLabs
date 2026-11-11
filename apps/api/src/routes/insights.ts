import { Router } from 'express';
import { SimulateRequestSchema } from '../domain';
import { requireRole } from '../middleware/auth';
import { parse, send } from '../middleware/http';
import { getCarrierRegion, getClientsAtRisk, getIntegrity, getSummary, getToday, runSimulation } from '../services/insights';

export const insightsRouter = Router();
const viewer = requireRole('viewer');

insightsRouter.get('/api/insights/summary', viewer, async (req, res) => send(req, res, await getSummary(), { meta: { synthetic: true } }));
insightsRouter.get('/api/insights/carrier-region', viewer, async (req, res) => send(req, res, await getCarrierRegion(), { meta: { synthetic: true } }));
insightsRouter.get('/api/insights/clients-at-risk', viewer, async (req, res) => send(req, res, await getClientsAtRisk(), { meta: { synthetic: true } }));
insightsRouter.get('/api/insights/integrity', viewer, async (req, res) => send(req, res, await getIntegrity(), { meta: { synthetic: true } }));
insightsRouter.get('/api/insights/today', viewer, async (req, res) => send(req, res, await getToday(), { meta: { projected: true, synthetic: true } }));

// POST but read-only: viewers may simulate (BLUEPRINT §2). Cookie sessions still need X-CSRF-Token.
insightsRouter.post('/api/simulate', viewer, async (req, res) => {
  const fixes = parse(SimulateRequestSchema, req.body ?? {});
  await send(req, res, await runSimulation(fixes), { meta: { projected: true, synthetic: true } });
});
