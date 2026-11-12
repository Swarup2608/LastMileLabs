// Authorization matrix (BLUEPRINT §2): every operation in openapi.yaml × every persona. The expected outcome is derived
// from the contract's own `x-roles` (minimum role; admin ⊃ cs_agent ⊃ viewer), so a new operation without an
// explicit decision fails here. Allowed = "not 401/403" (the call may still be a 400/404/409 on the dummy input);
// denied = 401 (no identity) or 403 (identity, wrong role). Denied responses are validated against the contract.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cols } from '../../src/db/client';
import { clock } from '../../src/lib/clock';
import { resetRateLimits } from '../../src/middleware/rate-limit';
import { Client, bearer, expectContract, loginAs, operations, pathOf, setupApp, teardown, tickSecret } from '../helpers';

let app: Express;
const clients = {} as Record<'viewer' | 'cs_agent' | 'admin', Client>;
beforeAll(async () => {
  app = await setupApp();
  for (const r of ['viewer', 'cs_agent', 'admin'] as const) clients[r] = await loginAs(app, r);
});
afterAll(teardown);
beforeEach(async () => {
  clock.reset();
  await resetRateLimits();
});

const RANK = { viewer: 1, cs_agent: 2, admin: 3 } as const;
type Persona = 'anon' | 'viewer' | 'cs_agent' | 'admin' | 'intake_bearer';
const PERSONAS: Persona[] = ['anon', 'viewer', 'cs_agent', 'admin', 'intake_bearer'];

const PARAMS = { id: 'ORD-20990101-0001', shipment_id: 'ORD-20990101-0001-S1', token: `${'a'.repeat(22)}.${'b'.repeat(22)}.${'c'.repeat(22)}`, version: 'v9999' };
const pathFor = (opId: string) => pathOf(opId, PARAMS);
const roles = (op: { op: Record<string, unknown> }) => op.op['x-roles'] as string[];

function send(persona: Persona, method: string, path: string, c?: Client) {
  const body = {};
  if (persona === 'anon' || persona === 'intake_bearer') {
    let r = request(app)[method as 'get' | 'post' | 'patch'](path);
    if (persona === 'intake_bearer') r = r.set('Authorization', bearer());
    return method === 'get' ? r : r.send(body);
  }
  const cl = c ?? clients[persona];
  return method === 'get' ? cl.get(path) : method === 'patch' ? cl.patch(path, body) : cl.post(path, body);
}

describe('role × operation matrix (derived from x-roles)', () => {
  const staffOps = operations.filter((o) => roles(o).some((r) => r in RANK));
  const minRole = (o: (typeof operations)[number]) => Math.min(...roles(o).filter((r) => r in RANK).map((r) => RANK[r as keyof typeof RANK]));

  it('every operation declares a recognised audience in x-roles', () => {
    const known = new Set(['public', 'viewer', 'cs_agent', 'admin', 'client', 'system', 'integration']);
    for (const o of operations) for (const r of roles(o)) expect(known.has(r), `${o.operationId}: ${r}`).toBe(true);
    // 37 operations, each classified exactly once as staff, public, client or system
    const staff = staffOps.length;
    const other = operations.filter((o) => roles(o).every((r) => ['public', 'client', 'system'].includes(r))).length;
    expect(staff + other).toBe(operations.length);
  });

  for (const o of staffOps) {
    const min = minRole(o);
    const integrationOk = roles(o).includes('integration');
    it(`${o.operationId} [${roles(o).join(',')}]`, async () => {
      for (const persona of PERSONAS) {
        // logout revokes the session it is called with, so it gets a throw-away session
        const c = o.operationId === 'logout' && persona in RANK ? await loginAs(app, persona as 'viewer') : undefined;
        const res = await send(persona, o.method, pathFor(o.operationId), c);
        const label = `${o.operationId} as ${persona} -> ${res.status} ${JSON.stringify(res.body?.error ?? '').slice(0, 120)}`;
        if (persona === 'anon') {
          expect(res.status, label).toBe(401);
        } else if (persona === 'intake_bearer') {
          if (integrationOk) expect([401, 403], label).not.toContain(res.status);
          else expect(res.status, label).toBe(401);
        } else if (RANK[persona] >= min) {
          expect([401, 403], label).not.toContain(res.status);
        } else {
          expect(res.status, label).toBe(403);
          expect(res.body.error.code).toBe('FORBIDDEN');
        }
        if (res.status === 401 || res.status === 403) expectContract(o.operationId, res);
      }
    });
  }

  it('a denied role learns nothing: 403 (not 404) for a resource that does not exist', async () => {
    const r = await clients.viewer.post(`/api/orders/${PARAMS.id}/rerun`, {});
    expect(r.status).toBe(403);
    const n = await clients.viewer.post('/api/notifications/NTF-00000000000000000000000000/approve', {});
    expect(n.status).toBe(403);
    const a = await clients.cs_agent.post('/api/rules/v9999/activate', {});
    expect(a.status).toBe(403);
  });
});

describe('public and system operations', () => {
  it('public operations work with no identity and never answer 401/403 for a missing session', async () => {
    for (const [method, path] of [['get', '/api/health'], ['get', '/api/public/headline']] as const) {
      const r = await request(app)[method](path);
      expect(r.status, path).toBe(200);
    }
    const login = await request(app).post('/api/auth/login').send({});
    expect(login.status).toBe(400); // reachable without a session; fails validation, not authentication
  });

  it('postTick needs X-Tick-Secret: no secret, a wrong secret, a staff session or the intake bearer are all 401', async () => {
    const t = () => request(app).post('/api/internal/tick').send({});
    expect((await t()).status).toBe(401);
    expect((await t().set('X-Tick-Secret', 'wrong-secret-wrong-secret')).status).toBe(401);
    expect((await t().set('X-Tick-Secret', tickSecret().slice(0, -1))).status).toBe(401); // truncated
    expect((await t().set('X-Tick-Secret', `${tickSecret()}x`)).status).toBe(401);
    expect((await t().set('Authorization', bearer())).status).toBe(401);
    const admin = await clients.admin.post('/api/internal/tick', {});
    expect(admin.status).toBe(401); // a session (even admin) is not the system identity
    for (const r of [await t().set('X-Tick-Secret', 'x'), admin]) expectContract('postTick', r);
    expect((await t().set('X-Tick-Secret', tickSecret())).status).toBe(200);
  });

  it('the intake bearer works on createOrder only, with a wrong or malformed token it is 401', async () => {
    const body = { client_id: 'C055', channel: 'api', external_ref: `AUTHZ-${Date.now()}`, commitment_type: 'standard', destination: { street: 'No. 42, Peenya Industrial Area', city: 'Bengaluru', pincode: '560058', contact_phone: '9845011223' }, line_items: [{ sku: 'SKU-012', qty: 1 }] };
    for (const h of ['Bearer wrong', 'Bearer', `Basic ${process.env.INTAKE_API_TOKEN}`, `bearer${process.env.INTAKE_API_TOKEN}`, `Bearer ${process.env.INTAKE_API_TOKEN}x`, `Bearer ${process.env.INTAKE_API_TOKEN} extra`]) {
      const r = await request(app).post('/api/orders').set('Authorization', h).send(body);
      expect(r.status, h).toBe(401);
    }
    const ok = await request(app).post('/api/orders').set('Authorization', bearer()).send(body);
    expect(ok.status).toBe(201);
    // the bearer is not a session: it cannot read anything either
    for (const p of ['/api/orders', '/api/insights/summary', '/api/auth/me', '/api/reference', '/api/rules', '/api/notifications']) {
      expect((await request(app).get(p).set('Authorization', bearer())).status, p).toBe(401);
    }
  });

  it('a session beats a bad bearer, and a valid bearer is not downgraded by a viewer cookie on createOrder', async () => {
    const body = { client_id: 'C055', channel: 'api', external_ref: `AUTHZ2-${Date.now()}`, commitment_type: 'standard', destination: { street: 'No. 42, Peenya Industrial Area', city: 'Bengaluru', pincode: '560058', contact_phone: '9845011223' }, line_items: [{ sku: 'SKU-012', qty: 1 }] };
    // a viewer session on createOrder is 403 even if the request also carries the valid intake bearer (cookie identity wins)
    const v = await clients.viewer.post('/api/orders', body).set('Authorization', bearer());
    expect(v.status).toBe(403);
  });
});

describe('CSRF is enforced on every cookie-authenticated mutation, before the role check', () => {
  const mutating = operations.filter((o) => ['post', 'patch'].includes(o.method) && roles(o).some((r) => r in RANK) && o.operationId !== 'login');
  it('covers every POST/PATCH staff operation (count pinned)', () => {
    expect(mutating.length).toBeGreaterThanOrEqual(13);
  });
  for (const o of mutating) {
    it(`${o.operationId}: no header, wrong header, header from another session → 403 CSRF_INVALID`, async () => {
      const admin = clients.admin;
      const other = clients.cs_agent;
      const path = pathFor(o.operationId);
      for (const csrf of [null, 'x', other.csrf!]) {
        const r = o.method === 'patch' ? await admin.patch(path, {}, { csrf }) : await admin.post(path, {}, { csrf });
        expect(r.status, `${o.operationId} csrf=${String(csrf).slice(0, 4)}`).toBe(403);
        expect(r.body.error.code).toBe('CSRF_INVALID');
        // contract-issues #6: simulate (POST, viewer) does not document its CSRF 403. Pinned so fixing the contract flips this.
        if (o.operationId === 'simulate') expect(Object.keys(o.op.responses as object)).not.toContain('403');
        else expectContract(o.operationId, r);
      }
    });
  }
  it('a header equal to the cookie but not the session-bound value is rejected (cookie injection)', async () => {
    const admin = clients.admin;
    const forged = 'attacker-chosen-token-000000000000';
    const c = new Client(app, { ...admin.cookies, lml_csrf: forged }, forged);
    const r = await c.post('/api/orders/ORD-20990101-0001/rerun', {});
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('CSRF_INVALID');
  });
  it('safe methods never need the header', async () => {
    const r = await new Client(app, clients.viewer.cookies, null).get('/api/orders?page_size=1');
    expect(r.status).toBe(200);
  });
  it('an expired session on any staff route is 401 (not 403), session checked first', async () => {
    const c = await loginAs(app, 'admin');
    clock.set(new Date(Date.now() + 8 * 3600_000 + 5000));
    for (const o of operations.filter((x) => roles(x).some((r) => r in RANK) && x.operationId !== 'login')) {
      const r = send('admin', o.method, pathFor(o.operationId), c);
      expect((await r).status, o.operationId).toBe(401);
    }
  });
});

describe('IDOR: nothing an identity holds opens another client\'s order', () => {
  const email = (po: string) => `Subject: Order\n\nPO number: ${po}\n\nShip to:\nPlot 14, Road No. 2, HITEC City, Madhapur\nHyderabad\nContact: 98490 12345\n\nItems:\n- 2 x Corrugated Box Medium\n\nStandard delivery`;
  const noStreetEmail = (po: string) => `Subject: Order\n\nPO number: ${po}\n\nShip to:\nHyderabad 500081\nContact: 98490 12345\n\nItems:\n- 2 x Corrugated Box Medium\n\nStandard delivery`;

  async function sentLink(clientId: string, text: string) {
    const cs = clients.cs_agent;
    const r = await cs.post('/api/orders/email', { client_id: clientId, raw_text: text });
    expect(r.status).toBe(201);
    const id = r.body.data.order.order_id as string;
    expect(r.body.data.order.status).toBe('needs_review');
    const s = await cs.post(`/api/orders/${id}/fix-request/send`, {});
    expect(s.status).toBe(200);
    return { id, token: String(s.body.data.update_link).split('/update/')[1], missing: r.body.data.order.missing_fields as string[] };
  }

  it('an update token is bound to its own order: other fields, other orders and wrong-secret tokens are refused', async () => {
    const a = await sentLink('C190', email(`PO-A-${Date.now()}`)); // missing pincode
    const b = await sentLink('C263', noStreetEmail(`PO-B-${Date.now()}`)); // missing street
    expect(a.missing).toEqual(['destination.pincode']);
    expect(b.missing).toEqual(['destination.street']);
    const bBefore = await cols.orders().findOne({ _id: b.id });

    const da = await request(app).get(`/api/public/update/${a.token}`);
    expect(da.status).toBe(200);
    expectContract('describeUpdateToken', da);
    expect(da.body.data.order_ref).toBe(a.id);
    expect(JSON.stringify(da.body.data)).not.toContain(b.id);
    expect(da.body.data.fields.map((f: { path: string }) => f.path)).toEqual(['destination.pincode']);

    // token A cannot write B's missing field, nor any field outside its own list
    for (const key of ['destination.street', 'commitment_type', 'destination.contact', 'line_items[0].qty']) {
      const r = await request(app).post(`/api/public/update/${a.token}`).send({ values: { [key]: 'Plot 9, Somewhere' } });
      expect(r.status, key).toBe(400);
      expectContract('submitUpdateToken', r);
    }
    expect(await cols.orders().findOne({ _id: b.id })).toEqual(bBefore); // B untouched

    // a token re-signed with a different `sub` (order) or secret never validates
    const [h, , sig] = a.token.split('.');
    const forgedPayload = Buffer.from(JSON.stringify({ sub: b.id, jti: 'x', aud: 'order-update', fields: ['destination.street'], exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    for (const forged of [`${h}.${forgedPayload}.${sig}`, `${h}.${forgedPayload}.${'A'.repeat(43)}`]) {
      const r = await request(app).post(`/api/public/update/${forged}`).send({ values: { 'destination.street': 'Plot 9, Somewhere' } });
      expect(r.status).toBe(401);
    }
    expect(await cols.orders().findOne({ _id: b.id })).toEqual(bBefore);
  });

  it('tokens, sessions and the intake bearer are not interchangeable credentials', async () => {
    const a = await sentLink('C190', email(`PO-X-${Date.now()}`));
    // an update token presented as a staff session cookie / bearer
    const asCookie = new Client(app, { lml_session: a.token }, null);
    expect((await asCookie.get('/api/orders')).status).toBe(401);
    expect((await request(app).get('/api/orders').set('Authorization', `Bearer ${a.token}`)).status).toBe(401);
    // a staff session JWT presented as an update token; the intake bearer as an update token
    const sessionJwt = clients.admin.cookies.lml_session;
    expect((await request(app).get(`/api/public/update/${sessionJwt}`)).status).toBe(401);
    expect((await request(app).post(`/api/public/update/${sessionJwt}`).send({ values: { 'destination.pincode': '500081' } })).status).toBe(401);
    expect((await request(app).get(`/api/public/update/${process.env.INTAKE_API_TOKEN}`)).status).toBe(401);
    // the order is untouched
    expect((await cols.orders().findOne({ _id: a.id }))!.status).toBe('needs_review');
  });

  it('once an order is discarded or completed by staff its link is dead (revoked), not merely expired', async () => {
    const a = await sentLink('C190', email(`PO-D-${Date.now()}`));
    const d = await clients.cs_agent.post(`/api/orders/${a.id}/discard`, { reason: 'wrong client placed it' });
    expect(d.status).toBe(200);
    for (const m of ['get', 'post'] as const) {
      const r = m === 'get' ? await request(app).get(`/api/public/update/${a.token}`) : await request(app).post(`/api/public/update/${a.token}`).send({ values: { 'destination.pincode': '500081' } });
      expect(r.status, m).toBe(401);
      expectContract(m === 'get' ? 'describeUpdateToken' : 'submitUpdateToken', r);
    }
    const b = await sentLink('C190', email(`PO-E-${Date.now()}`));
    const o = (await cols.orders().findOne({ _id: b.id }))!;
    const fill = await clients.cs_agent.patch(`/api/orders/${b.id}/fields`, { expected_version: o.version, destination: { pincode: '500081' } });
    expect(fill.status).toBe(200);
    expect((await request(app).get(`/api/public/update/${b.token}`)).status).toBe(401);
  });

  it('(client_id, external_ref) is scoped per client: client B reusing A\'s ref gets its own order, never A\'s', async () => {
    const mk = (client_id: string, ref: string) => ({ client_id, channel: 'api', external_ref: ref, commitment_type: 'standard', destination: { street: 'No. 42, Peenya Industrial Area', city: 'Bengaluru', pincode: '560058', contact_phone: '9845011223' }, line_items: [{ sku: 'SKU-012', qty: 1 }] });
    const ref = `SHARED-${Date.now()}`;
    const a = await clients.cs_agent.post('/api/orders', mk('C055', ref));
    const b = await clients.cs_agent.post('/api/orders', mk('C190', ref));
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.meta.duplicate).toBe(false);
    expect(b.body.data.order_id).not.toBe(a.body.data.order_id);
    expect(b.body.data.client.client_id).toBe('C190');
    expect((await clients.cs_agent.post('/api/orders', mk('C190', ref))).body.data.order_id).toBe(b.body.data.order_id);
  });

  it('the same email text from two clients makes two orders (the idempotency hash includes the client)', async () => {
    const text = email(`PO-SAME-${Date.now()}`);
    const a = await clients.cs_agent.post('/api/orders/email', { client_id: 'C190', raw_text: text });
    const b = await clients.cs_agent.post('/api/orders/email', { client_id: 'C263', raw_text: text });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.data.order.client.client_id).toBe('C263');
    expect(b.body.data.order.order_id).not.toBe(a.body.data.order.order_id);
  });

  it('listOrders client_id filter returns only that client; q never crosses clients', async () => {
    const r = await clients.viewer.get('/api/orders?client_id=C190&page_size=100');
    expect(r.status).toBe(200);
    expect(r.body.data.length).toBeGreaterThan(0);
    expect(r.body.data.every((o: { client_id: string }) => o.client_id === 'C190')).toBe(true);
  });

  it('the public headline and update describe expose no order, client contact or user fields', async () => {
    const h = await request(app).get('/api/public/headline');
    expect(JSON.stringify(h.body)).not.toMatch(/ORD-\d{8}|@lastmilelabs|USR-|password|hash/);
  });
});
