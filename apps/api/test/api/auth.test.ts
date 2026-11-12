// R-AUTH: AT-28, AT-30..AT-36 (API side). Responses validated against openapi.yaml.
import type { Express } from 'express';
import { decodeJwt } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cols } from '../../src/db/client';
import { clock } from '../../src/lib/clock';
import { resetRateLimits } from '../../src/middleware/rate-limit';
import { Client, EMAILS, ORIGIN, PASSWORDS, bearer, cookiesFrom, expectContract, freshIp, loginAs, setupApp, teardown } from '../helpers';

let app: Express;
beforeAll(async () => {
  app = await setupApp();
});
afterAll(teardown);
beforeEach(async () => {
  clock.reset();
  await resetRateLimits();
});

const login = (body: unknown, ip = freshIp(), origin: string | null = ORIGIN) => {
  let r = request(app).post('/api/auth/login').set('X-Forwarded-For', ip);
  if (origin) r = r.set('Origin', origin);
  return r.send(body as object);
};

describe('AT-30 login success', () => {
  it('normalises email, sets hardened cookies, 8 h JWT, csrf cookie = data.csrf_token, audits auth.login', async () => {
    const before = await cols.users().findOne({ email: EMAILS.cs_agent });
    const res = await login({ email: ' CS@LastMileLabs.example ', password: PASSWORDS.cs_agent });
    expect(res.status).toBe(200);
    expectContract('login', res);
    expect(res.body.data).toMatchObject({ role: 'cs_agent', email: 'cs@lastmilelabs.example' });
    expect(JSON.stringify(res.body)).not.toMatch(/password_hash|\$2[aby]\$/);
    const raw = (res.headers['set-cookie'] as unknown as string[]).join('\n');
    const session = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('lml_session='))!;
    expect(session).toMatch(/HttpOnly/);
    expect(session).toMatch(/Secure/);
    expect(session).toMatch(/SameSite=Lax/);
    expect(session).toMatch(/Max-Age=28800/);
    expect(raw).toMatch(/lml_csrf=/);
    const c = cookiesFrom(res);
    expect(c.lml_csrf).toBe(res.body.data.csrf_token);
    const jwt = decodeJwt(c.lml_session);
    expect((jwt.exp as number) - (jwt.iat as number)).toBe(28800);
    const after = await cols.users().findOne({ email: EMAILS.cs_agent });
    expect(after!.last_login_at?.getTime() ?? 0).toBeGreaterThan(before?.last_login_at?.getTime() ?? 0);
    expect(await cols.audit().countDocuments({ action: 'auth.login', 'actor.email': EMAILS.cs_agent })).toBeGreaterThan(0);
    const me = await new Client(app, c, c.lml_csrf).get('/api/auth/me');
    expect(me.status).toBe(200);
    expectContract('getMe', me);
    expect(me.body.data.email).toBe(EMAILS.cs_agent);
  });
});

describe('AT-31 login failure', () => {
  it('wrong password and unknown email → identical 401 bodies, no cookie, no password in audit', async () => {
    const a = await login({ email: EMAILS.viewer, password: 'definitely-not-it-123' });
    const b = await login({ email: 'nobody@lastmilelabs.example', password: 'definitely-not-it-123' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expectContract('login', a);
    expect(a.body).toEqual(b.body);
    expect(a.body.error.code).toBe('UNAUTHORIZED');
    expect(a.headers['set-cookie']).toBeUndefined();
    const fails = await cols.audit().find({ action: 'auth.login_failed' }).toArray();
    expect(fails.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(fails)).not.toContain('definitely-not-it-123');
  });
  it('an extra body key → 400', async () => {
    const r = await login({ email: EMAILS.viewer, password: PASSWORDS.viewer, role: 'admin' });
    expect(r.status).toBe(400);
    expectContract('login', r);
  });
});

describe('AT-32 role enforcement (deny by default)', () => {
  it('viewer cannot mutate; cs_agent cannot activate rules; bearer only on createOrder', async () => {
    const viewer = await loginAs(app, 'viewer');
    const cs = await loginAs(app, 'cs_agent');
    const v = await viewer.post('/api/orders/email', { client_id: 'C190', raw_text: 'Deliver 5 LED Bulb 9W to Mumbai' });
    expect(v.status).toBe(403);
    expect(v.body.error.code).toBe('FORBIDDEN');
    const r = await cs.post('/api/rules/v1/activate', {});
    expect(r.status).toBe(403);
    expectContract('activateRules', r);
    const b = await request(app).post('/api/notifications/NTF-00000000000000000000000000/approve').set('Authorization', bearer()).send({});
    expect(b.status).toBe(401);
    const list = await request(app).get('/api/orders').set('Authorization', bearer());
    expect(list.status).toBe(401);
  });
});

describe('AT-33 logout', () => {
  it('204, both cookies cleared (Max-Age=0), old session replay → 401', async () => {
    const c = await loginAs(app, 'viewer');
    const r = await c.post('/api/auth/logout');
    expect(r.status).toBe(204);
    const sc = (r.headers['set-cookie'] as unknown as string[]).join('\n');
    expect(sc).toMatch(/lml_session=;.*Max-Age=0/);
    expect(sc).toMatch(/lml_csrf=;.*Max-Age=0/);
    const me = await c.get('/api/auth/me');
    expect(me.status).toBe(401);
    expectContract('getMe', me);
  });
});

describe('AT-34 session expiry', () => {
  it('no cookie → 401 on staff routes; session past exp (clock + 8 h 1 s) → 401', async () => {
    expect((await request(app).get('/api/insights/summary')).status).toBe(401);
    const c = await loginAs(app, 'viewer');
    expect((await c.get('/api/insights/summary')).status).toBe(200);
    clock.set(new Date(Date.now() + 8 * 3600_000 + 1000));
    expect((await c.get('/api/insights/summary')).status).toBe(401);
  });
  it('tampered session cookie → 401', async () => {
    const c = await loginAs(app, 'admin');
    const bad = new Client(app, { ...c.cookies, lml_session: `${c.cookies.lml_session.slice(0, -4)}AAAA` }, c.csrf);
    expect((await bad.get('/api/auth/me')).status).toBe(401);
  });
});

describe('AT-35 login rate limits', () => {
  it('5 failures for one email → the 6th (even correct) → 429 with Retry-After', async () => {
    for (let i = 0; i < 5; i++) expect((await login({ email: EMAILS.admin, password: `wrong-password-${i}` })).status).toBe(401);
    const r = await login({ email: EMAILS.admin, password: PASSWORDS.admin });
    expect(r.status).toBe(429);
    expectContract('login', r);
    expect(r.body.error.code).toBe('RATE_LIMITED');
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
  });
  it('the 21st login request from one IP within 15 min → 429', async () => {
    const ip = '10.200.0.1';
    for (let i = 0; i < 20; i++) expect((await login({ email: `user${i}@x.example`, password: 'wrong-password-x' }, ip)).status).toBe(401);
    expect((await login({ email: EMAILS.viewer, password: PASSWORDS.viewer }, ip)).status).toBe(429);
  });
});

describe('AT-36 CSRF', () => {
  it('cookie mutation without or with a wrong X-CSRF-Token → 403 CSRF_INVALID; GET never needs it', async () => {
    const cs = await loginAs(app, 'cs_agent');
    const a = await cs.post('/api/orders/email', { client_id: 'C190', raw_text: 'x' }, { csrf: null });
    expect(a.status).toBe(403);
    expect(a.body.error.code).toBe('CSRF_INVALID');
    const b = await cs.post('/api/orders/email', { client_id: 'C190', raw_text: 'x' }, { csrf: 'not-the-token' });
    expect(b.body.error.code).toBe('CSRF_INVALID');
    expect((await cs.get('/api/insights/today')).status).toBe(200);
  });
  it('login from a foreign Origin → 403 CSRF_INVALID', async () => {
    const r = await login({ email: EMAILS.viewer, password: PASSWORDS.viewer }, freshIp(), 'https://evil.example');
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('CSRF_INVALID');
  });
  it('bearer createOrder without X-CSRF-Token → 201 (exempt), actor integration', async () => {
    const r = await request(app)
      .post('/api/orders')
      .set('Authorization', bearer())
      .send({ client_id: 'C055', channel: 'api', external_ref: `CSRF-EXEMPT-${Date.now()}`, commitment_type: 'standard', destination: { street: 'No. 42, Peenya Industrial Area', city: 'Bengaluru', pincode: '560058', contact_phone: '9845011223' }, line_items: [{ sku: 'SKU-012', qty: 10 }] });
    expect(r.status).toBe(201);
    expectContract('createOrder', r);
    const a = await cols.audit().findOne({ 'entity.id': r.body.data.order_id, action: 'order.created' });
    expect(a?.actor.type).toBe('integration');
  });
});

describe('AT-28 operator injection / strict validation', () => {
  it('object where a primitive is expected → 400; array query param → 400', async () => {
    const cs = await loginAs(app, 'cs_agent');
    const r = await cs.post('/api/orders/email', { client_id: { $ne: null }, raw_text: 'x' });
    expect(r.status).toBe(400);
    expectContract('createEmailOrder', r);
    const q = await cs.get('/api/orders?client_id=C001&client_id=C002');
    expect(q.status).toBe(400);
    const l = await login({ email: { $ne: null }, password: { $ne: null } });
    expect(l.status).toBe(400);
  });
  it('public routes over the limit → 429', async () => {
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await request(app).get('/api/public/headline').set('X-Forwarded-For', '10.201.0.1')).status;
    expect(last).toBe(429);
  });
});
