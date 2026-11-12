// Input hardening: strict zod at every boundary, oversized and malformed bodies, operator injection, prototype keys,
// boundary values, pagination/sort/filter semantics. Every error body is validated against the contract.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cols } from '../../src/db/client';
import { resetRateLimits } from '../../src/middleware/rate-limit';
import { type Client, expectContract, loginAs, operations, setupApp, teardown } from '../helpers';

let app: Express;
let cs: Client;
let admin: Client;
let viewer: Client;
beforeAll(async () => {
  app = await setupApp();
  cs = await loginAs(app, 'cs_agent');
  admin = await loginAs(app, 'admin');
  viewer = await loginAs(app, 'viewer');
});
afterAll(teardown);
beforeEach(async () => {
  await resetRateLimits();
});

let n = 0;
const uniq = () => `${Date.now()}-${++n}`;
const goodOrder = (over: Record<string, unknown> = {}) => ({
  client_id: 'C055',
  channel: 'api',
  external_ref: `VAL-${uniq()}`,
  commitment_type: 'standard',
  destination: { street: 'No. 42, Peenya Industrial Area', city: 'Bengaluru', pincode: '560058', contact_phone: '9845011223' },
  line_items: [{ sku: 'SKU-012', qty: 1 }],
  ...over,
});
const goodEmail = (extra = '') => `Subject: Order\n\nPO number: ${uniq()}\n\nShip to:\nPlot 14, Road No. 2, HITEC City, Madhapur\nHyderabad 500081\nContact: 98490 12345\n\nItems:\n- 2 x Corrugated Box Medium\n\nStandard delivery${extra}`;

describe('createOrder: field boundaries (400 with details; nothing is stored)', () => {
  const before = async () => cols.orders().estimatedDocumentCount();
  const cases: [string, Record<string, unknown>][] = [
    ['client_id lower-case', { client_id: 'c055' }],
    ['client_id too long', { client_id: 'C0555' }],
    ['client_id operator object', { client_id: { $ne: null } }],
    ['client_id array', { client_id: ['C055'] }],
    ['client_id missing', { client_id: undefined }],
    ['channel email (use the email route)', { channel: 'email' }],
    ['channel unknown', { channel: 'fax' }],
    ['external_ref 65 chars', { external_ref: 'a'.repeat(65) }],
    ['external_ref with a space', { external_ref: 'a b' }],
    ['external_ref empty', { external_ref: '' }],
    ['external_ref operator object', { external_ref: { $gt: '' } }],
    ['commitment unknown', { commitment_type: 'overnight' }],
    ['carrier_id G', { carrier_id: 'G' }],
    ['carrier_id lower-case', { carrier_id: 'a' }],
    ['received_at not ISO', { received_at: '12/11/2026' }],
    ['received_at without offset', { received_at: '2026-11-12T09:30:00' }],
    ['received_at far future', { received_at: '2099-01-01T00:00:00Z' }],
    ['destination unknown key', { destination: { street: 'x', zip: '1' } }],
    ['destination.street 201 chars', { destination: { street: 's'.repeat(201) } }],
    ['destination.pincode 13 chars', { destination: { pincode: '1'.repeat(13) } }],
    ['destination.city 61 chars', { destination: { city: 'c'.repeat(61) } }],
    ['destination as array', { destination: [] }],
    ['destination number', { destination: 5 }],
    ['line qty 0', { line_items: [{ sku: 'SKU-012', qty: 0 }] }],
    ['line qty 10000', { line_items: [{ sku: 'SKU-012', qty: 10000 }] }],
    ['line qty 1.5', { line_items: [{ sku: 'SKU-012', qty: 1.5 }] }],
    ['line qty string', { line_items: [{ sku: 'SKU-012', qty: '5' }] }],
    ['line qty negative', { line_items: [{ sku: 'SKU-012', qty: -1 }] }],
    ['line qty NaN-like string', { line_items: [{ sku: 'SKU-012', qty: 'NaN' }] }],
    ['line sku bad pattern', { line_items: [{ sku: 'sku-012', qty: 1 }] }],
    ['line sku 4 digits', { line_items: [{ sku: 'SKU-0123', qty: 1 }] }],
    ['line unknown key', { line_items: [{ sku: 'SKU-012', qty: 1, price: 5 }] }],
    ['21 line items', { line_items: Array.from({ length: 21 }, () => ({ sku: 'SKU-012', qty: 1 })) }],
    ['line_items not an array', { line_items: { sku: 'SKU-012' } }],
    ['product_text 121 chars', { line_items: [{ product_text: 'p'.repeat(121), qty: 1 }] }],
    ['top-level unknown key', { priority: 'high' }],
    ['constructor key', { constructor: { prototype: { admin: true } } }],
  ];
  for (const [name, patch] of cases) {
    it(name, async () => {
      const c0 = await before();
      const body = goodOrder();
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete (body as Record<string, unknown>)[k];
        else (body as Record<string, unknown>)[k] = v;
      }
      const r = await cs.post('/api/orders', body);
      expect(r.status, JSON.stringify(r.body).slice(0, 200)).toBe(400);
      expect(r.body.error.code).toBe('VALIDATION_ERROR');
      expectContract('createOrder', r);
      expect(await before()).toBe(c0);
    });
  }

  it('a literal __proto__ key in the JSON text is an unknown key (400) and pollutes nothing', async () => {
    const body = JSON.stringify(goodOrder()).replace(/^\{/, '{"__proto__":{"admin":true},');
    const r = await request(app)
      .post('/api/orders')
      .set('Cookie', Object.entries(cs.cookies).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; '))
      .set('X-CSRF-Token', cs.csrf!)
      .set('Content-Type', 'application/json')
      .send(body);
    expect(r.status, JSON.stringify(r.body).slice(0, 200)).toBe(400);
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  });

  it('exact boundaries accepted: qty 1 and 9999, 20 lines, 64-char ref, street 200 chars', async () => {
    const lines = Array.from({ length: 20 }, (_, i) => ({ sku: 'SKU-012', qty: i === 0 ? 1 : 1 }));
    const r = await cs.post('/api/orders', goodOrder({ external_ref: 'r'.repeat(64), line_items: lines, destination: { street: 's'.repeat(200), city: 'Bengaluru', pincode: '560058', contact_phone: '9845011223' } }));
    expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(201);
    expectContract('createOrder', r);
    const big = await cs.post('/api/orders', goodOrder({ line_items: [{ sku: 'SKU-012', qty: 9999 }] }));
    expect(big.status).toBe(201);
    expect(big.body.data.status).toBe('allocation_blocked'); // 9999 units are not stocked anywhere
    expect(big.body.data.risk).toBeTruthy();
  });

  it('unknown client → 404; unserved city → needs_review with CITY_NOT_SERVED; unresolved product text → missing sku', async () => {
    const nf = await cs.post('/api/orders', goodOrder({ client_id: 'C999' }));
    expect(nf.status).toBe(404);
    expectContract('createOrder', nf);
    const pune = await cs.post('/api/orders', goodOrder({ destination: { street: 'No. 1 MG Road', city: 'Pune', pincode: '411001', contact_phone: '9845011223' } }));
    expect(pune.status).toBe(201);
    expect(pune.body.data.status).toBe('needs_review');
    expect(pune.body.data.address_reasons).toContain('CITY_NOT_SERVED');
    expect(pune.body.data.missing_fields).toContain('destination.city');
    expect(pune.body.data.fix_request.status).toBe('draft');
    const prod = await cs.post('/api/orders', goodOrder({ line_items: [{ product_text: 'flux capacitor', qty: 2 }] }));
    expect(prod.body.data.missing_fields).toEqual(['line_items[0].sku']);
    const alias = await cs.post('/api/orders', goodOrder({ line_items: [{ product_text: 'Corrugated Box Medium', qty: 2 }] }));
    expect(alias.body.data.status).toBe('scored');
    expect(alias.body.data.line_items[0].sku).toMatch(/^SKU-\d{3}$/);
  });

  it('a blank structured order (no destination, no lines) is stored as needs_review with every field listed, nothing defaulted', async () => {
    const r = await cs.post('/api/orders', { client_id: 'C055', channel: 'other' });
    expect(r.status).toBe(201);
    expect(r.body.data.status).toBe('needs_review');
    expect(r.body.data.missing_fields).toEqual(['commitment_type', 'destination.street', 'destination.city', 'destination.pincode', 'destination.contact', 'line_items']);
    expect(r.body.data.destination.street).toBeNull();
    expect(r.body.data.commitment_type ?? null).toBeNull();
    expect(r.body.data.promised_date ?? null).toBeNull();
    expect(r.body.data.eta_date ?? null).toBeNull();
    expectContract('createOrder', r);
  });

  it('received_at: the same instant in Z and +05:30 gives the same IST dates; the cutoff flips at 08:00:00 IST', async () => {
    const day = '2026-10-20';
    const a = await cs.post('/api/orders', goodOrder({ commitment_type: 'same_day', received_at: `${day}T07:59:59+05:30` }));
    const b = await cs.post('/api/orders', goodOrder({ commitment_type: 'same_day', received_at: `${day}T08:00:00+05:30` }));
    const c = await cs.post('/api/orders', goodOrder({ commitment_type: 'same_day', received_at: '2026-10-20T02:30:00Z' })); // = 08:00:00 IST
    expect(a.body.data.risk.causes).not.toContain('CUTOFF_MISS');
    expect(a.body.data.pick_list_date).toBe(day);
    expect(b.body.data.risk.causes).toContain('CUTOFF_MISS');
    expect(b.body.data.pick_list_date).toBe('2026-10-21');
    expect(c.body.data.pick_list_date).toBe(b.body.data.pick_list_date);
    expect(c.body.data.promised_date).toBe(b.body.data.promised_date);
  });

  it('a received_at up to 5 minutes ahead is tolerated (clock skew), beyond that it is rejected', async () => {
    const ok = await cs.post('/api/orders', goodOrder({ received_at: new Date(Date.now() + 2 * 60_000).toISOString() }));
    expect(ok.status).toBe(201);
    const bad = await cs.post('/api/orders', goodOrder({ received_at: new Date(Date.now() + 10 * 60_000).toISOString() }));
    expect(bad.status).toBe(400);
  });
});

describe('createEmailOrder: size, encoding and content', () => {
  it('raw_text: empty, 50,001 chars, non-string, operator object → 400', async () => {
    for (const raw_text of ['', 'x'.repeat(50001), 12345, { $ne: '' }, ['a'], null]) {
      const r = await cs.post('/api/orders/email', { client_id: 'C190', raw_text });
      expect(r.status, JSON.stringify(raw_text).slice(0, 30)).toBe(400);
      expectContract('createEmailOrder', r);
    }
  });
  it('channel can only be email or other; unknown keys rejected', async () => {
    expect((await cs.post('/api/orders/email', { client_id: 'C190', raw_text: goodEmail(), channel: 'api' })).status).toBe(400);
    expect((await cs.post('/api/orders/email', { client_id: 'C190', raw_text: goodEmail(), extra: 1 })).status).toBe(400);
    const ok = await cs.post('/api/orders/email', { client_id: 'C190', raw_text: goodEmail(), channel: 'other' });
    expect(ok.status).toBe(201);
    expect(ok.body.data.order.channel).toBe('other');
  });
  it('over 12,000 chars is not parsed: needs_review with every field missing and nothing invented', async () => {
    const r = await cs.post('/api/orders/email', { client_id: 'C190', raw_text: `${goodEmail()}\n${'filler line about nothing\n'.repeat(600)}` });
    expect(r.status).toBe(201);
    expectContract('createEmailOrder', r);
    const o = r.body.data.order;
    expect(o.status).toBe('needs_review');
    expect(o.destination.street ?? null).toBeNull();
    expect(o.destination.pincode ?? null).toBeNull();
    expect(o.line_items).toEqual([]);
    expect(o.missing_fields).toContain('destination.pincode');
    expect(r.body.data.parsed_email.status).toBe('needs_review');
  });
  it('exactly 12,000 chars is still parsed (the limit is "over")', async () => {
    const head = goodEmail();
    const r = await cs.post('/api/orders/email', { client_id: 'C190', raw_text: head + ' '.repeat(12000 - head.length - 1) + '.' });
    expect(r.status).toBe(201);
    expect(r.body.data.order.destination.pincode).toBe('500081');
  });
  it('emoji, RTL text, NUL and control characters never cause a 5xx and nothing is invented', async () => {
    for (const noise of ['\u0000', '‮', '🚚📦 ', '​​', 'ＨＹＤＥＲＡＢＡＤ', '<script>alert(1)</script>', "'; DROP TABLE orders; --", '${jndi:ldap://x}', '{{7*7}}']) {
      const r = await cs.post('/api/orders/email', { client_id: 'C190', raw_text: goodEmail(`\n${noise}`) });
      expect(r.status, JSON.stringify(noise)).toBeLessThan(500);
      expectContract('createEmailOrder', r);
    }
  });
  it('an email with no order content at all becomes needs_review, not a crash or an invented order', async () => {
    const r = await cs.post('/api/orders/email', { client_id: 'C190', raw_text: `Hello team, thanks for the meeting yesterday. ${uniq()}` });
    expect(r.status).toBe(201);
    expect(r.body.data.order.status).toBe('needs_review');
    expect(r.body.data.order.missing_fields.length).toBeGreaterThanOrEqual(5);
    expect(r.body.data.order.line_items).toEqual([]);
  });
});

describe('body parsing', () => {
  const raw = (method: 'post' | 'patch', path: string) => request(app)[method](path).set('Cookie', Object.entries(cs.cookies).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ')).set('X-CSRF-Token', cs.csrf!);
  it('malformed JSON → 400 VALIDATION_ERROR (not 500, not an HTML page)', async () => {
    const r = await raw('post', '/api/orders/email').set('Content-Type', 'application/json').send('{"client_id": "C190", "raw_text": ');
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
    expectContract('createEmailOrder', r);
  });
  it('non-object JSON (null, string, number, array) → 400', async () => {
    for (const body of ['null', '"text"', '42', '[]', '[{"client_id":"C190"}]', 'true']) {
      const r = await raw('post', '/api/orders').set('Content-Type', 'application/json').send(body);
      expect(r.status, body).toBe(400);
      expectContract('createOrder', r);
    }
  });
  it('wrong content types are ignored by the JSON parser and fail validation (400), never 5xx', async () => {
    for (const [type, body] of [['text/plain', '{"client_id":"C190"}'], ['application/x-www-form-urlencoded', 'client_id=C190&raw_text=x'], ['application/xml', '<a/>']] as const) {
      const r = await raw('post', '/api/orders/email').set('Content-Type', type).send(body);
      expect(r.status, type).toBe(400);
      expectContract('createEmailOrder', r);
    }
  });
  it('a body over the 256 kB limit → 400 "too large" and the app keeps working', async () => {
    const r = await raw('post', '/api/orders/email').set('Content-Type', 'application/json').send(JSON.stringify({ client_id: 'C190', raw_text: 'x'.repeat(300_000) }));
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/too large/i);
    expectContract('createEmailOrder', r);
    expect((await viewer.get('/api/reference')).status).toBe(200);
  });
  it('deeply nested JSON is rejected by validation, not by a stack overflow', async () => {
    let nested: unknown = 'x';
    for (let i = 0; i < 2000; i++) nested = { a: nested };
    const r = await raw('post', '/api/orders').set('Content-Type', 'application/json').send(JSON.stringify({ client_id: 'C055', channel: 'api', destination: nested }));
    expect(r.status).toBe(400);
  });
  it('duplicate JSON keys: the last one wins and is validated like any other value', async () => {
    const r = await raw('post', '/api/orders').set('Content-Type', 'application/json').send('{"client_id":"C055","client_id":"nope","channel":"api"}');
    expect(r.status).toBe(400);
  });
  it('unknown routes and methods return the JSON envelope, never an HTML stack trace', async () => {
    for (const [m, p] of [['delete', '/api/orders/ORD-20261112-0001'], ['put', '/api/orders'], ['get', '/api/nope'], ['post', '/api/orders/ORD-20261112-0001/unknown']] as const) {
      const r = await request(app)[m](p);
      expect(r.status, `${m} ${p}`).toBe(404);
      expect(r.headers['content-type']).toMatch(/json/);
      expect(r.body.error.code).toBe('NOT_FOUND');
      expect(JSON.stringify(r.body)).not.toMatch(/node_modules|at \w+ \(/);
    }
  });
});

describe('strict bodies: an unknown key is a 400 on every mutating route', () => {
  const ID = 'ORD-20990101-0001';
  const routes: [string, 'post' | 'patch', string, Record<string, unknown>, string][] = [
    ['createEmailOrder', 'post', '/api/orders/email', { client_id: 'C190', raw_text: 'x' }, 'createEmailOrder'],
    ['updateOrderFields', 'patch', `/api/orders/${ID}/fields`, { expected_version: 0, commitment_type: 'standard' }, 'updateOrderFields'],
    ['discardOrder', 'post', `/api/orders/${ID}/discard`, { reason: 'duplicate order' }, 'discardOrder'],
    ['rerunOrder', 'post', `/api/orders/${ID}/rerun`, {}, 'rerunOrder'],
    ['setShipmentCarrier', 'post', `/api/orders/${ID}/shipments/${ID}-S1/carrier`, { carrier_id: 'A', expected_version: 0 }, 'setShipmentCarrier'],
    ['sendFixRequest', 'post', `/api/orders/${ID}/fix-request/send`, {}, 'sendFixRequest'],
    ['createNotificationDraft', 'post', `/api/orders/${ID}/notifications`, {}, 'createNotificationDraft'],
    ['updateNotificationDraft', 'patch', '/api/notifications/NTF-00000000000000000000000000', { subject: 'A subject' }, 'updateNotificationDraft'],
    ['approveNotification', 'post', '/api/notifications/NTF-00000000000000000000000000/approve', {}, 'approveNotification'],
    ['rejectNotification', 'post', '/api/notifications/NTF-00000000000000000000000000/reject', { reason: 'not needed' }, 'rejectNotification'],
    ['simulateInboundReply', 'post', '/api/inbox/simulate', { subject: 'Re: x', body: 'y' }, 'simulateInboundReply'],
    ['simulate', 'post', '/api/simulate', { enforce_cutoff: true }, 'simulate'],
  ];
  for (const [name, method, path, valid, op] of routes) {
    it(`${name}: valid shape plus one extra key → 400 (and the same body without it is not 400)`, async () => {
      const as = admin;
      const bad = await as[method](path, { ...valid, injected_field: 1 });
      expect(bad.status, name).toBe(400);
      expect(bad.body.error.code).toBe('VALIDATION_ERROR');
      // contract-issues #7: the empty-body POST operations return 400 for a stray body but do not document it. Pinned.
      const documented = Object.keys((operations.find((o) => o.operationId === op)!.op.responses as object));
      if (['rerunOrder', 'sendFixRequest', 'createNotificationDraft', 'approveNotification'].includes(op)) expect(documented).not.toContain('400');
      else expectContract(op, bad);
      const good = await as[method](path, valid);
      expect(good.status, `${name} baseline ${JSON.stringify(good.body).slice(0, 120)}`).not.toBe(400);
    });
  }
  it('createRules and activateRules reject unknown keys; login and tick reject them too', async () => {
    expect((await admin.post('/api/rules', { version: 'v50', injected: 1 })).status).toBe(400);
    expect((await admin.post('/api/rules/v50/activate', { force: true })).status).toBe(400);
    expect((await request(app).post('/api/internal/tick').set('X-Tick-Secret', process.env.TICK_SECRET!).send({ now: new Date().toISOString(), extra: 1 })).status).toBe(400);
  });
  it('notification PATCH cannot set status, approver or any server-owned field', async () => {
    for (const k of ['status', 'approved_by', 'approved_at', 'sent_at', 'stale', 'order_id', 'created_by']) {
      const r = await cs.patch('/api/notifications/NTF-00000000000000000000000000', { subject: 'A subject', [k]: 'x' });
      expect(r.status, k).toBe(400);
    }
  });
  it('updateOrderFields cannot set status, version, risk, carrier, provenance or warehouse', async () => {
    for (const k of ['status', 'version', 'risk', 'shipments', 'field_provenance', 'warehouse_ranking', 'client_id', 'pick_list_date', 'eta_date', 'requested_carrier_id']) {
      const r = await cs.patch(`/api/orders/${ID}/fields`, { expected_version: 0, commitment_type: 'standard', [k]: 'x' });
      expect(r.status, k).toBe(400);
    }
  });
  it('updateOrderFields needs at least one field and a non-negative integer expected_version', async () => {
    for (const body of [{ expected_version: 0 }, {}, { expected_version: -1, commitment_type: 'standard' }, { expected_version: 1.5, commitment_type: 'standard' }, { expected_version: '1', commitment_type: 'standard' }, { commitment_type: 'standard' }, { expected_version: 0, line_items: [] }]) {
      const r = await cs.patch(`/api/orders/${ID}/fields`, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expectContract('updateOrderFields', r);
    }
  });
  it('string length bounds: discard/reject reason 2 vs 3 vs 200 vs 201 chars; subject and body limits', async () => {
    for (const [reason, status] of [['ab', 400], ['abc', 404], ['r'.repeat(200), 404], ['r'.repeat(201), 400]] as const) {
      expect((await cs.post(`/api/orders/${ID}/discard`, { reason })).status, `discard ${reason.length}`).toBe(status);
      expect((await cs.post('/api/notifications/NTF-00000000000000000000000000/reject', { reason })).status, `reject ${reason.length}`).toBe(status);
    }
    const p = (b: object) => cs.patch('/api/notifications/NTF-00000000000000000000000000', b);
    expect((await p({ subject: 'ab' })).status).toBe(400);
    expect((await p({ subject: 's'.repeat(141) })).status).toBe(400);
    expect((await p({ body: 'too short' })).status).toBe(400);
    expect((await p({ body: 'b'.repeat(2001) })).status).toBe(400);
    expect((await p({})).status).toBe(400);
    expect((await p({ subject: 'abc' })).status).toBe(404);
  });
  it('inbound reply bounds: subject 1..200, body 1..12000, from <= 120', async () => {
    const post = (b: object) => cs.post('/api/inbox/simulate', b);
    expect((await post({ subject: '', body: 'x' })).status).toBe(400);
    expect((await post({ subject: 's'.repeat(201), body: 'x' })).status).toBe(400);
    expect((await post({ subject: 'Re: x', body: '' })).status).toBe(400);
    expect((await post({ subject: 'Re: x', body: 'b'.repeat(12001) })).status).toBe(400);
    expect((await post({ subject: 'Re: x', body: 'x', from: 'f'.repeat(121) })).status).toBe(400);
  });
  it('simulate bounds: pct 0..100 integers only, booleans only for toggles', async () => {
    for (const body of [{ fix_addresses_pct: -1 }, { fix_addresses_pct: 100.5 }, { fix_addresses_pct: '50' }, { stock_fix_pct: 101 }, { enforce_cutoff: 'true' }, { block_bad_lanes: 1 }]) {
      const r = await viewer.post('/api/simulate', body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expectContract('simulate', r);
    }
    const lo = await viewer.post('/api/simulate', { fix_addresses_pct: 0, stock_fix_pct: 0 });
    const hi = await viewer.post('/api/simulate', { fix_addresses_pct: 100, stock_fix_pct: 100 });
    expect(lo.status).toBe(200);
    expect(hi.status).toBe(200);
    expect(hi.body.data.projected_late_rate).toBeLessThan(lo.body.data.projected_late_rate);
    expect(lo.body.data.projected_late_rate).toBeCloseTo(lo.body.data.baseline_late_rate, 9);
    expect((await viewer.post('/api/simulate', {})).status).toBe(200); // all defaults
  });
});

describe('query strings: pagination, filtering, sorting', () => {
  const get = (p: string) => viewer.get(p);
  it('page and page_size bounds (400 outside, never a silent clamp)', async () => {
    for (const q of ['page=0', 'page=-1', 'page=abc', 'page=1.5', 'page=100001', 'page_size=0', 'page_size=101', 'page_size=abc', 'page_size=', 'page=1e3', 'page=%20', 'page_size=1;2']) {
      const r = await get(`/api/orders?${q}`);
      expect(r.status, q).toBe(400);
      expectContract('listOrders', r);
    }
    expect((await get('/api/orders?page=100000&page_size=100')).body.data).toEqual([]); // far past the end: empty, not an error
    expect((await get('/api/orders?page_size=100')).status).toBe(200);
    expect((await get('/api/orders?page=1&page_size=1')).body.data).toHaveLength(1);
  });
  it('unknown, repeated and bracketed (operator-style) parameters → 400', async () => {
    for (const q of ['foo=1', 'status=scored&status=needs_review', 'status[$ne]=x', 'client_id[$ne]=C001', 'risk_level[]=HIGH', 'sort=name', 'scope=yesterday', 'channel=sms', 'demo_batch=1', 'demo_batch=yes', 'status=scored,bogus', 'status=', 'risk_level=high', 'client_id=C1', 'q=']) {
      const r = await get(`/api/orders?${q}`);
      expect(r.status, q).toBe(400);
    }
  });
  it('comma lists for status and risk_level; AND across filters', async () => {
    const both = await get('/api/orders?status=scored,needs_review&page_size=100');
    expect(both.status).toBe(200);
    const statuses = new Set(both.body.data.map((o: { status: string }) => o.status));
    expect([...statuses].every((s) => s === 'scored' || s === 'needs_review')).toBe(true);
    expect(statuses.size).toBe(2);
    const hi = await get('/api/orders?status=scored&risk_level=HIGH&channel=api&page_size=100');
    expectContract('listOrders', hi);
    for (const o of hi.body.data) {
      expect(o.status).toBe('scored');
      expect(o.risk.level).toBe('HIGH');
      expect(o.channel).toBe('api');
    }
    expect(hi.body.meta.total).toBeGreaterThanOrEqual(hi.body.data.length);
  });
  it('demo_batch=true|false partition the list; discarded orders are hidden unless asked for', async () => {
    const all = (await get('/api/orders?page_size=1')).body.meta.total as number;
    const demo = (await get('/api/orders?demo_batch=true&page_size=1')).body.meta.total as number;
    const live = (await get('/api/orders?demo_batch=false&page_size=1')).body.meta.total as number;
    expect(demo + live).toBe(all);
    const r = await cs.post('/api/orders', { client_id: 'C055', channel: 'other' });
    await cs.post(`/api/orders/${r.body.data.order_id}/discard`, { reason: 'validation test cleanup' });
    expect((await get('/api/orders?page_size=1')).body.meta.total).toBe(all);
    const disc = await get('/api/orders?status=discarded&page_size=100');
    expect(disc.body.data.map((o: { order_id: string }) => o.order_id)).toContain(r.body.data.order_id);
  });
  it('sort received_desc: strictly non-increasing; pages are disjoint and cover the whole result', async () => {
    const pageSize = 40;
    const first = await get(`/api/orders?status=scored&page_size=${pageSize}`);
    const total = first.body.meta.total as number;
    const ids: string[] = [];
    let prev = Infinity;
    for (let p = 1; p <= Math.ceil(total / pageSize); p++) {
      const r = await get(`/api/orders?status=scored&page_size=${pageSize}&page=${p}`);
      for (const o of r.body.data) {
        const t = Date.parse(o.received_at);
        expect(t).toBeLessThanOrEqual(prev);
        prev = t;
        ids.push(o.order_id);
      }
    }
    expect(ids).toHaveLength(total);
    expect(new Set(ids).size).toBe(total);
  });
  it('sort rupees_at_risk_desc is monotone across page boundaries', async () => {
    const vals: number[] = [];
    for (let p = 1; p <= 3; p++) {
      const r = await get(`/api/orders?status=scored&sort=rupees_at_risk_desc&page_size=50&page=${p}`);
      vals.push(...r.body.data.map((o: { risk: { rupees_at_risk_inr: number } }) => o.risk.rupees_at_risk_inr));
    }
    expect(vals.length).toBeGreaterThan(50);
    for (let i = 1; i < vals.length; i++) expect(vals[i]).toBeLessThanOrEqual(vals[i - 1]);
  });
  it('sort due_at_asc is one global order across pages (earliest fix deadline first, orders without one last)', async () => {
    // make sure there are needs_review orders both with a draft deadline and without (sent request → no deadline)
    const mk = async () => (await cs.post('/api/orders/email', { client_id: 'C190', raw_text: `Subject: Order\n\nPO ${uniq()}\n\nShip to:\nPlot 14, Road No. 2, HITEC City, Madhapur\nHyderabad\nContact: 98490 12345\n\nItems:\n- 2 x Corrugated Box Medium\n\nStandard delivery` })).body.data.order.order_id as string;
    const a = await mk();
    await mk();
    await cs.post(`/api/orders/${a}/fix-request/send`, {});
    const seq: (string | null)[] = [];
    for (let p = 1; p <= 40; p++) {
      const r = await get(`/api/orders?status=needs_review&sort=due_at_asc&page_size=5&page=${p}`);
      expectContract('listOrders', r);
      if (!r.body.data.length) break;
      for (const o of r.body.data) seq.push(o.fix_request?.status === 'draft' ? o.fix_request.due_at : null);
    }
    const firstNull = seq.indexOf(null);
    if (firstNull >= 0) expect(seq.slice(firstNull).every((x) => x === null), 'orders without a deadline must sort after every order with one').toBe(true);
    const dated = seq.filter((x): x is string => x !== null);
    expect(dated).toEqual([...dated].sort());
  });
  it('q: matches prefixes only; operator objects and regex payloads are literal text; 61 chars is 400', async () => {
    for (const q of ['{"$ne":null}', '$where', '.*', '^', '(a+)+$', '\\', '[', 'a{1,', '%00']) {
      const r = await get(`/api/orders?q=${encodeURIComponent(q)}`);
      expect(r.status, q).toBe(200);
      expect(r.body.meta.total).toBe(0);
    }
    expect((await get('/api/orders?q=ORD')).body.meta.total).toBeGreaterThan(0);
    expect((await get('/api/orders?q=RD-')).body.meta.total).toBe(0); // prefix, not substring
  });
  it('ReDoS-style q returns quickly', async () => {
    const t0 = Date.now();
    await get(`/api/orders?q=${'a'.repeat(60)}`);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
  it('clients: limit bounds and prefix search by id or name', async () => {
    for (const q of ['limit=0', 'limit=51', 'limit=abc', 'limit=-1', 'q=' + 'x'.repeat(61), 'foo=1']) expect((await get(`/api/clients?${q}`)).status, q).toBe(400);
    const r = await get('/api/clients?q=C19&limit=3');
    expect(r.body.data.length).toBeLessThanOrEqual(3);
    expect(r.body.data.every((c: { client_id: string }) => c.client_id.startsWith('C19'))).toBe(true);
    expect((await get(`/api/clients?q=${encodeURIComponent('.*')}`)).body.data).toEqual([]);
  });
  it('audit: entity_type enum, entity_id charset and paging; no filter-less dump of the whole log', async () => {
    for (const q of ['', 'entity_type=order', 'entity_id=ORD-1', 'entity_type=user&entity_id=USR-X', 'entity_type=order&entity_id=' + encodeURIComponent('{"$ne":1}'), 'entity_type=order&entity_id=a', 'entity_type=order&entity_id=ORD-20261112-0001&page_size=101']) {
      const r = await get(`/api/audit?${q}`);
      expect(r.status, q).toBe(400);
      expectContract('listAudit', r);
    }
    const ok = await get('/api/audit?entity_type=order&entity_id=ORD-29990101-0001');
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual([]);
  });
  it('inventory check: duplicate or unknown warehouses, bad SKU, bad qty, too many lines → 400', async () => {
    for (const q of ['warehouses=W1,W1&lines=SKU-001:1', 'warehouses=W11&lines=SKU-001:1', 'warehouses=W0&lines=SKU-001:1', 'warehouses=W1&lines=SKU-001:0', 'warehouses=W1&lines=SKU-001:10000', 'warehouses=W1&lines=SKU-1:1', 'warehouses=W1&lines=', 'warehouses=&lines=SKU-001:1', 'warehouses=W1', 'lines=SKU-001:1', 'warehouses=W1&lines=SKU-001:1&x=1', `warehouses=W1&lines=${Array.from({ length: 21 }, (_, i) => `SKU-${String(i + 1).padStart(3, '0')}:1`).join(',')}`]) {
      const r = await get(`/api/inventory/check?${q}`);
      expect(r.status, q).toBe(400);
      expectContract('checkInventory', r);
    }
    const all = await get(`/api/inventory/check?warehouses=${Array.from({ length: 10 }, (_, i) => `W${i + 1}`).join(',')}&lines=SKU-001:1,SKU-002:2`);
    expect(all.status).toBe(200);
    expectContract('checkInventory', all);
  });
  it('path ids that do not match the documented pattern are 404, not 400 or 500', async () => {
    for (const id of ['abc', 'ORD-1', 'ORD-20261112-00001', 'ord-20261112-0001', 'ORD-20261112-0001%20', '%24where', '..%2F..%2Fetc%2Fpasswd', 'ORD-20261112-0001-S1']) {
      const r = await get(`/api/orders/${id}`);
      expect(r.status, id).toBe(404);
      expectContract('getOrder', r);
    }
    expect((await get('/api/notifications?status=bogus')).status).toBe(400);
    expect((await cs.post('/api/notifications/NTF-123/approve', {})).status).toBe(404);
    expect((await admin.post('/api/rules/vX/activate', {})).status).toBe(404);
    expect((await admin.post('/api/rules/v99999/activate', {})).status).toBe(404);
  });
});

describe('public update link input', () => {
  it('malformed tokens are 401 (never 400/500) and never reveal why', async () => {
    for (const t of ['abc', 'a.b.c', `${'a'.repeat(30)}`, `${'a'.repeat(2049)}.b.c`, '....', 'a b.c.d', '%00.%00.%00']) {
      const r = await request(app).get(`/api/public/update/${t}`);
      expect(r.status, t.slice(0, 30)).toBe(401);
      expectContract('describeUpdateToken', r);
    }
  });
  it('submit bodies: values must be a non-empty record of short strings or integers; prototype keys are refused', async () => {
    const tok = `${'a'.repeat(22)}.${'b'.repeat(22)}.${'c'.repeat(22)}`;
    for (const body of [{}, { values: 'x' }, { values: [] }, { values: { a: { $ne: 1 } } }, { values: { a: 1.5 } }, { values: { a: 'x'.repeat(201) } }, { values: { a: 1 }, extra: 1 }, { values: Object.fromEntries(Array.from({ length: 26 }, (_, i) => [`k${i}`, 'v'])) }]) {
      const r = await request(app).post(`/api/public/update/${tok}`).send(body);
      expect([400, 401], JSON.stringify(body).slice(0, 60)).toContain(r.status);
    }
    const r = await request(app).post(`/api/public/update/${tok}`).set('Content-Type', 'application/json').send('{"values":{"__proto__":"x","constructor":"y"}}');
    expect([400, 401]).toContain(r.status);
    expect(({} as Record<string, unknown>).x).toBeUndefined(); // the global Object prototype is untouched
  });
});

describe('login input', () => {
  const login = (b: unknown, ip: string) => request(app).post('/api/auth/login').set('X-Forwarded-For', ip).send(b as object);
  it('bad shapes are 400 and never touch the user collection query as operators', async () => {
    let i = 0;
    for (const b of [{}, { email: 'a@b.example' }, { password: 'x' }, { email: 'not-an-email', password: 'x' }, { email: 'a@b.example', password: '' }, { email: 'a@b.example', password: 'p'.repeat(129) }, { email: `${'a'.repeat(250)}@b.example`, password: 'x' }, { email: { $gt: '' }, password: 'x' }, { email: ['a@b.example'], password: 'x' }, { email: 'a@b.example', password: ['x'] }]) {
      const r = await login(b, `10.77.0.${++i}`);
      expect(r.status, JSON.stringify(b).slice(0, 60)).toBe(400);
      expectContract('login', r);
      expect(r.headers['set-cookie']).toBeUndefined();
    }
  });
  it('a 128-char password is accepted by validation (and simply fails authentication)', async () => {
    const r = await login({ email: 'viewer@lastmilelabs.example', password: 'p'.repeat(128) }, '10.77.1.1');
    expect(r.status).toBe(401);
  });
  it('the bcrypt-truncation edge: a password sharing the first 72 bytes with the real one is not accepted', async () => {
    const real = process.env.SEED_PASSWORD_VIEWER!;
    const r = await login({ email: 'viewer@lastmilelabs.example', password: `${real}-extra-suffix` }, '10.77.1.2');
    expect(r.status).toBe(401); // real password is < 72 bytes, so the suffix is part of the compared string
  });
});
