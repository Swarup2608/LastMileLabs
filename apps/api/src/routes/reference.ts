// Reference data, client picker, synthetic inventory check, rules versions, audit trail.
import { Router } from 'express';
import { CITIES, InventoryCheckQuerySchema, ListAuditQuerySchema, ListClientsQuerySchema, RulesConfigInputSchema } from '../domain';
import { cols } from '../db/client';
import { actorOf, requestId, requireRole } from '../middleware/auth';
import { emptyBody, parse, send } from '../middleware/http';
import { AppError } from '../lib/errors';
import { checkInventory } from '../inventory/provider';
import { CATALOG } from '../seed/catalog';
import { refData } from '../services/refdata';
import { activateRules, createRules, listRules, rulesOut } from '../services/rules';
import { clientRef } from '../services/serialize';

export const referenceRouter = Router();
const viewer = requireRole('viewer');

referenceRouter.get('/api/reference', viewer, async (req, res) => {
  const ref = await refData();
  await send(
    req,
    res,
    {
      carriers: ref.carriers.map((c) => ({ carrier_id: c._id, carrier_name: c.carrier_name, has_api: c.has_api, preferred_supplier_agreement: c.preferred_supplier_agreement, base_rate_inr: c.base_rate_inr })),
      warehouses: ref.warehouses.map((w) => ({ warehouse_id: w._id, warehouse_name: w.warehouse_name, city: w.city, region: w.region, pick_list_cutoff: w.pick_list_cutoff })),
      cities: CITIES.map((c) => ({ ...c })),
      skus: CATALOG.map((s) => ({ sku: s.sku, name: s.name, synthetic: true as const })),
    },
    { meta: { synthetic: true } },
  );
});

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

referenceRouter.get('/api/clients', viewer, async (req, res) => {
  const q = parse(ListClientsQuerySchema, req.query, 'query');
  const term = q.q?.trim();
  const filter = term ? { $or: [{ _id: { $regex: `^${escapeRe(term.toUpperCase())}` } }, { client_name: { $regex: `^${escapeRe(term)}`, $options: 'i' } }] } : {};
  const rows = await cols.clients().find(filter).sort({ client_name: 1 }).limit(q.limit).toArray();
  await send(req, res, rows.map(clientRef));
});

referenceRouter.get('/api/inventory/check', viewer, async (req, res) => {
  const q = parse(InventoryCheckQuerySchema, req.query, 'query');
  const { rules } = await refData();
  await send(req, res, await checkInventory(q.warehouses, q.lines, rules.max_shipments_per_order), { meta: { synthetic: true } });
});

referenceRouter.get('/api/audit', viewer, async (req, res) => {
  const q = parse(ListAuditQuerySchema, req.query, 'query');
  const page = q.page as number;
  const page_size = q.page_size as number;
  const filter = { 'entity.type': q.entity_type, 'entity.id': q.entity_id };
  const [rows, total] = await Promise.all([
    cols.audit().find(filter).sort({ ts: -1, _id: -1 }).skip((page - 1) * page_size).limit(page_size).toArray(),
    cols.audit().countDocuments(filter),
  ]);
  const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : undefined);
  await send(
    req,
    res,
    rows.map((a) => ({
      ts: a.ts.toISOString(),
      actor: a.actor,
      action: a.action,
      entity: a.entity,
      before: a.before,
      after: a.after,
      reason: a.reason,
      meta: { ...(a.meta.request_id ? { request_id: a.meta.request_id } : {}), ...(a.meta.due_at ? { due_at: iso(a.meta.due_at) } : {}), ...(a.meta.processed_at ? { processed_at: iso(a.meta.processed_at) } : {}) },
    })),
    { meta: { page, page_size, total } },
  );
});

referenceRouter.get('/api/rules', viewer, async (req, res) => send(req, res, (await listRules()).map(rulesOut)));

referenceRouter.post('/api/rules', requireRole('admin'), async (req, res) => {
  const input = parse(RulesConfigInputSchema, req.body);
  await send(req, res, rulesOut(await createRules(input, actorOf(req), requestId(req))), { status: 201 });
});

referenceRouter.post('/api/rules/:version/activate', requireRole('admin'), async (req, res) => {
  const v = String(req.params.version);
  if (!/^v[0-9]{1,4}$/.test(v)) throw new AppError('NOT_FOUND', 'Rules version not found');
  parse(emptyBody, req.body);
  await send(req, res, rulesOut(await activateRules(v, actorOf(req), requestId(req))), { status: 202 });
});
