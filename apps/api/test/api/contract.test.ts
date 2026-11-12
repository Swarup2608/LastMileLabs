// Contract conformance against .forge/contracts/openapi.yaml: (1) every operationId has a route, (2) every staff
// operation denies a caller with no session (deny by default), (3) a happy-path call per operation returns a body
// that validates against the documented response schema. Other suites validate their responses the same way.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cols } from '../../src/db/client';
import { istDate } from '../../src/domain';
import { resetRateLimits } from '../../src/middleware/rate-limit';
import { type Client, expectContract, loginAs, operations, patchedAllOf, pathOf, setupApp, spec, teardown, tickSecret } from '../helpers';

let app: Express;
let admin: Client;
let viewer: Client;
beforeAll(async () => {
  app = await setupApp();
  admin = await loginAs(app, 'admin');
  viewer = await loginAs(app, 'viewer');
});
afterAll(teardown);

const PUBLIC = new Set(['login', 'getHealth', 'postTick', 'getPublicHeadline', 'describeUpdateToken', 'submitUpdateToken']);
const call = (c: Client | null, method: string, path: string, body?: unknown) => {
  if (!c) {
    const r = request(app)[method as 'get'](path);
    return method === 'get' ? r : r.send((body ?? {}) as object);
  }
  return method === 'get' ? c.get(path) : method === 'patch' ? c.patch(path, body ?? {}) : c.post(path, body ?? {});
};

describe('openapi.yaml coverage', () => {
  it('declares 37 operations, each with a unique operationId, x-roles and x-stories', () => {
    expect(operations).toHaveLength(37);
    expect(new Set(operations.map((o) => o.operationId)).size).toBe(37);
    for (const o of operations) {
      expect(o.op['x-roles'], o.operationId).toBeDefined();
      expect(o.op['x-stories'], o.operationId).toBeDefined();
    }
    expect((spec.info as { version: string }).version).toBe('1.1.0');
  });

  it('known contract defect #5 (allOf over a closed schema) is limited to the two logged instances', () => {
    expect(patchedAllOf.sort()).toEqual(['Order.destination', 'RulesConfig']);
  });

  it('every operation is routed (never the catch-all 404)', async () => {
    for (const o of operations) {
      const r = await call(null, o.method, pathOf(o.operationId, { id: 'ORD-20261112-0001', shipment_id: 'SHP-00000000000000000000000000', token: 'x', version: 'v1' }));
      expect(String(r.body?.error?.message ?? ''), `${o.operationId} ${o.method.toUpperCase()} ${o.path}`).not.toMatch(/^No route/);
    }
  });

  it('every staff operation without a session → 401 with the error envelope', async () => {
    await resetRateLimits();
    for (const o of operations.filter((x) => !PUBLIC.has(x.operationId))) {
      const r = await call(null, o.method, pathOf(o.operationId, { id: 'ORD-20261112-0001', shipment_id: 'SHP-00000000000000000000000000', version: 'v1' }));
      expect(r.status, o.operationId).toBe(401);
      expectContract(o.operationId, r);
    }
  });
});

describe('happy-path responses match the documented schemas', () => {
  it('system, reference and insights reads', async () => {
    await resetRateLimits();
    const reads: [string, Client | null, string][] = [
      ['getHealth', null, '/api/health'],
      ['getReference', viewer, '/api/reference'],
      ['listClients', viewer, '/api/clients?q=C19&limit=5'],
      ['getInsightsSummary', viewer, '/api/insights/summary'],
      ['getCarrierRegion', viewer, '/api/insights/carrier-region'],
      ['getClientsAtRisk', viewer, '/api/insights/clients-at-risk'],
      ['getInsightsToday', viewer, '/api/insights/today'],
      ['getIntegrity', viewer, '/api/insights/integrity'],
      ['listRules', viewer, '/api/rules'],
      ['listNotifications', viewer, '/api/notifications'],
      ['listOrders', viewer, '/api/orders?page_size=100'],
      ['getMe', viewer, '/api/auth/me'],
      ['checkInventory', viewer, '/api/inventory/check?warehouses=W1,W2&lines=SKU-001:5,SKU-012:2'],
    ];
    for (const [op, c, path] of reads) {
      const r = await call(c, 'get', path);
      expect(r.status, `${op} ${JSON.stringify(r.body).slice(0, 200)}`).toBe(200);
      expectContract(op, r);
    }
  });

  it('health reports degraded LLM (disabled) and redis disabled in tests (AT-09 API side)', async () => {
    const r = await request(app).get('/api/health');
    expect(r.body.data).toMatchObject({ db: 'ok', llm: 'disabled', redis: 'disabled', status: 'degraded' });
  });

  it('getOrder / getOrderRisk / listAudit on a seeded demo order', async () => {
    const o = await cols.orders().findOne({ demo_batch: true, demo_date: istDate(new Date()), status: 'scored' });
    expect(o).toBeTruthy();
    const g = await viewer.get(`/api/orders/${o!._id}`);
    expect(g.status).toBe(200);
    expectContract('getOrder', g);
    expect(g.body.data.warehouse_ranking).toHaveLength(10);
    const k = await viewer.get(`/api/orders/${o!._id}/risk`);
    expectContract('getOrderRisk', k);
    const a = await viewer.get(`/api/audit?entity_type=order&entity_id=${o!._id}`);
    expectContract('listAudit', a);
    const missing = await viewer.get('/api/orders/ORD-20991231-9999');
    expect(missing.status).toBe(404);
    expectContract('getOrder', missing);
  });

  it('every listed order summary validates (demo batch: needs_review, scored, allocation_blocked)', async () => {
    for (const status of ['needs_review', 'scored', 'allocation_blocked']) {
      const r = await viewer.get(`/api/orders?status=${status}&page_size=100`);
      expect(r.status).toBe(200);
      expectContract('listOrders', r);
    }
  });

  it('a full order of each status validates', async () => {
    for (const status of ['needs_review', 'scored', 'allocation_blocked'] as const) {
      const o = await cols.orders().findOne({ status });
      if (!o) continue;
      const g = await viewer.get(`/api/orders/${o._id}`);
      expectContract('getOrder', g);
    }
  });

  it('getPublicHeadline: aggregates only (no client/order/user fields), cache header, matches the summary', async () => {
    const r = await request(app).get('/api/public/headline');
    expect(r.status).toBe(200);
    expectContract('getPublicHeadline', r);
    expect(r.headers['cache-control']).toBe('public, max-age=300');
    const keys = Object.keys(r.body.data).sort();
    expect(keys).toEqual(
      ['at_risk_clients', 'at_risk_revenue_inr', 'bad_lanes', 'baseline_late_rate', 'deliveries', 'late', 'late_rate', 'measured', 'period', 'projected_upstream_fix_late_rate', 'route_deviation_share', 'total_cost_inr', 'upstream_four_share'].sort(),
    );
    expect(JSON.stringify(r.body.data)).not.toMatch(/client_id|client_name|order_id|user|email|C\d{3}"/);
    for (const b of r.body.data.bad_lanes) expect(Object.keys(b).sort()).toEqual(['carrier_id', 'clean_late_rate', 'fix_carrier_id', 'fix_clean_late_rate', 'region']);
    const s = (await viewer.get('/api/insights/summary')).body.data;
    expect(r.body.data.late).toBe(s.late);
    expect(r.body.data.total_cost_inr).toBe(s.total_cost_inr);
  });

  it('simulate (POST, viewer allowed) returns a projected result', async () => {
    const r = await viewer.post('/api/simulate', { enforce_cutoff: true, fix_addresses_pct: 100, stock_fix_pct: 100, block_bad_lanes: true });
    expect(r.status).toBe(200);
    expectContract('simulate', r);
    expect(r.body.meta.projected).toBe(true);
    expect(Math.abs(r.body.data.projected_late_rate - 0.074)).toBeLessThanOrEqual(0.003);
    const bad = await viewer.post('/api/simulate', { fix_addresses_pct: 101 });
    expect(bad.status).toBe(400);
    expectContract('simulate', bad);
  });

  it('postTick and checkInventory edge cases', async () => {
    const t = await request(app).post('/api/internal/tick').set('X-Tick-Secret', tickSecret()).send({});
    expect(t.status).toBe(200);
    expectContract('postTick', t);
    const inv = await viewer.get('/api/inventory/check?warehouses=W1&lines=SKU-001:5');
    const before = await cols.inventory().find().toArray();
    await viewer.get('/api/inventory/check?warehouses=W1,W2,W3&lines=SKU-001:9999');
    expect(await cols.inventory().find().toArray()).toEqual(before); // read-only (AT-14)
    expectContract('checkInventory', inv);
    const bad = await viewer.get('/api/inventory/check?warehouses=W99&lines=SKU-001:5');
    expect(bad.status).toBe(400);
  });

  it('docs: /docs serves Swagger UI and /docs/openapi.json the contract', async () => {
    const d = await request(app).get('/docs/');
    expect(d.status).toBe(200);
    expect(d.text).toMatch(/swagger/i);
    const j = await request(app).get('/docs/openapi.json');
    expect(j.body.info.version).toBe('1.1.0');
  });

  it('X-Request-Id is echoed and appears in meta.request_id', async () => {
    const r = await viewer.get('/api/reference').set('X-Request-Id', 'test-request-0001');
    expect(r.headers['x-request-id']).toBe('test-request-0001');
    expect(r.body.meta.request_id).toBe('test-request-0001');
  });
});
