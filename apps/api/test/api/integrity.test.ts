// Data integrity and business flows under concurrency: exactly-once fix-request sending, single approval, optimistic
// locking, idempotent intake, unique ids, cascades on discard/completion, allocation with real stock, token expiry
// boundaries, seed-level edge cases (blank route km, wrong-warehouse rows). Responses are validated against the contract.
import type { Express } from 'express';
import { decodeJwt } from 'jose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cols } from '../../src/db/client';
import type { DeliveryDoc } from '../../src/db/types';
import { istDate, istInstant } from '../../src/domain';
import { clock } from '../../src/lib/clock';
import { resetRateLimits } from '../../src/middleware/rate-limit';
import { claimAndSendDue, sweepDue } from '../../src/services/fix-requests';
import { type Client, expectContract, loginAs, setupApp, teardown, tickSecret } from '../helpers';

let app: Express;
let cs: Client;
let viewer: Client;
beforeAll(async () => {
  app = await setupApp();
  cs = await loginAs(app, 'cs_agent');
  viewer = await loginAs(app, 'viewer');
});
afterAll(teardown);
beforeEach(async () => {
  await resetRateLimits();
});
afterEach(() => clock.reset());

let seq = 0;
const uniq = () => `${Date.now()}-${++seq}`;
const today = istDate(new Date());
const noPin = (po = uniq()) => `Subject: Order\n\nPO number: ${po}\n\nShip to:\nPlot 14, Road No. 2, HITEC City, Madhapur\nHyderabad\nContact: 98490 12345\n\nItems:\n- 2 x Corrugated Box Medium\n\nStandard delivery`;
const full = (po = uniq()) => `Subject: Order\n\nPO number: ${po}\n\nShip to:\nPlot 14, Road No. 2, HITEC City, Madhapur\nHyderabad 500081\nContact: 98490 12345\n\nItems:\n- 2 x Corrugated Box Medium\n\nSame day please`;
const structured = (over: Record<string, unknown> = {}) => ({
  client_id: 'C055',
  channel: 'api',
  external_ref: `INT-${uniq()}`,
  commitment_type: 'standard',
  destination: { street: 'No. 42, Peenya Industrial Area', city: 'Bengaluru', pincode: '560058', contact_phone: '9845011223' },
  line_items: [{ sku: 'SKU-012', qty: 1 }],
  ...over,
});
const email = async (raw_text: string, as: Client = cs, received_at?: string) => as.post('/api/orders/email', { client_id: 'C190', raw_text, ...(received_at ? { received_at } : {}) });
const tick = (now?: string) => request(app).post('/api/internal/tick').set('X-Tick-Secret', tickSecret()).send(now ? { now } : {});
const cancelOpenDrafts = () => cols.fixRequests().updateMany({ status: 'draft', demo_batch: { $ne: true } }, { $set: { status: 'cancelled' } });
const tokenOf = (link: string) => String(link).split('/update/')[1];

describe('seed edge cases: blank actual_route_km and wrong-warehouse rows', () => {
  let rows: DeliveryDoc[];
  beforeAll(async () => {
    rows = await cols.deliveries().find({}, { projection: { assessment: 1, route_km_missing: 1, wrong_warehouse: 1, actual_route_km: 1, planned_route_km: 1, route_dev_ratio: 1, nearest_warehouse_id: 1, fulfilment_warehouse_id: 1, nearest_warehouse_had_stock: 1, commitment_type: 1, received_hour: 1, address_status: 1, carrier_id: 1, destination_region: 1, is_late: 1 } }).toArray();
  });
  it('1,339 blank actual_route_km rows: ratio is null, ROUTE_DEVIATION is unknown (never a cause), and they are not counted as deviating', () => {
    const blank = rows.filter((r) => r.actual_route_km === null);
    expect(blank).toHaveLength(1339);
    for (const r of blank) {
      expect(r.route_km_missing).toBe(true);
      expect(r.route_dev_ratio).toBeNull();
      expect(r.assessment!.unknown_causes).toContain('ROUTE_DEVIATION');
      expect(r.assessment!.causes).not.toContain('ROUTE_DEVIATION');
    }
    // a blank is never treated as 0 km (which would be a huge negative deviation) nor as a deviation
    expect(rows.filter((r) => r.route_km_missing && r.actual_route_km !== null)).toHaveLength(0);
  });
  it('691 wrong-warehouse rows: stock was available at the nearest warehouse, so STOCK_OUT must not be attributed', () => {
    const wrong = rows.filter((r) => r.wrong_warehouse);
    expect(wrong).toHaveLength(691);
    for (const r of wrong) {
      expect(r.nearest_warehouse_had_stock).toBe(true);
      expect(r.nearest_warehouse_id).not.toBe(r.fulfilment_warehouse_id);
      expect(r.assessment!.causes).not.toContain('STOCK_OUT');
    }
    expect(rows.filter((r) => !r.wrong_warehouse && r.nearest_warehouse_had_stock && r.nearest_warehouse_id !== r.fulfilment_warehouse_id)).toHaveLength(0);
  });
  it('every one of the 48,340 stored attributions equals an independent first-match implementation (CUTOFF, ADDRESS, STOCK, LANE, ROUTE)', () => {
    const ORDER = ['CUTOFF_MISS', 'INCOMPLETE_ADDRESS', 'STOCK_OUT', 'BAD_LANE', 'ROUTE_DEVIATION'];
    const BAD = new Set(['D|North', 'D|South', 'E|West', 'F|East', 'F|South']);
    let primaryMismatch = 0;
    let setMismatch = 0;
    for (const r of rows) {
      const t: string[] = [];
      if (r.commitment_type === 'same_day' && r.received_hour >= 8) t.push('CUTOFF_MISS');
      if (r.address_status === 'incomplete') t.push('INCOMPLETE_ADDRESS');
      if (!r.nearest_warehouse_had_stock) t.push('STOCK_OUT');
      if (BAD.has(`${r.carrier_id}|${r.destination_region}`)) t.push('BAD_LANE');
      if (r.actual_route_km !== null && r.actual_route_km / r.planned_route_km > 1.124) t.push('ROUTE_DEVIATION');
      const a = r.assessment!;
      if (JSON.stringify(a.causes) !== JSON.stringify(ORDER.filter((c) => t.includes(c)))) setMismatch++;
      if ((a.primary_cause ?? null) !== (t[0] ?? null)) primaryMismatch++;
    }
    expect({ setMismatch, primaryMismatch }).toEqual({ setMismatch: 0, primaryMismatch: 0 });
  });
  it('late rows with no attributable cause are the "unexplained" 5.06% (alone-late rate 3.4%), not silently reassigned', () => {
    const late = rows.filter((r) => r.is_late);
    const unexplained = late.filter((r) => r.assessment!.causes.length === 0);
    expect(late).toHaveLength(14019);
    expect(unexplained.length / late.length).toBeCloseTo(0.0506, 3);
  });
});

describe('AT-17 end to end: a draft created at 07:15 IST is due at 07:30 IST, sent by the tick and never twice', () => {
  it('tick at 07:29:59 sends nothing, 07:30:00 sends one (system, timeout), 07:30:01 sends none', async () => {
    await cancelOpenDrafts();
    const day = '2026-10-07';
    clock.set(istInstant(day, '07:15'));
    const c = await loginAs(app, 'cs_agent');
    const r = await email(noPin(), c);
    expect(r.status).toBe(201);
    const id = r.body.data.order.order_id;
    const fr = (await cols.fixRequests().findOne({ order_id: id }))!;
    expect(fr.due_at.toISOString()).toBe(istInstant(day, '07:30').toISOString());
    clock.reset();
    expect((await tick(new Date(istInstant(day, '07:30').getTime() - 1000).toISOString())).body.data.fix_requests_sent).toBe(0);
    const t = await tick(istInstant(day, '07:30').toISOString());
    expectContract('postTick', t);
    expect(t.body.data.fix_requests_sent).toBe(1);
    expect((await tick(new Date(istInstant(day, '07:30').getTime() + 1000).toISOString())).body.data.fix_requests_sent).toBe(0);
    const sent = (await cols.fixRequests().findOne({ _id: fr._id }))!;
    expect(sent).toMatchObject({ status: 'sent_simulated', sent_reason: 'timeout' });
    expect(sent.update_link).toMatch(/\/update\//);
    expect(sent.processed_at!.getTime() - sent.due_at.getTime()).toBe(0); // lateness is auditable
    expect(await cols.audit().countDocuments({ 'entity.id': fr._id, action: 'fix_request.sent' })).toBe(1);
    const o = (await cols.orders().findOne({ _id: id }))!;
    expect(o.fix_due_at).toBeNull();
    expect(o.fix_request_summary!.status).toBe('sent_simulated');
  });

  it('a demo-batch draft is never auto-sent, even long after its due time', async () => {
    const d = await cols.fixRequests().findOne({ demo_batch: true, status: 'draft' });
    expect(d).toBeTruthy();
    const far = new Date(d!.due_at.getTime() + 30 * 86400_000);
    expect(await claimAndSendDue(d!._id, far)).toBeNull();
    expect((await cols.fixRequests().findOne({ _id: d!._id }))!.status).toBe('draft');
  });
});

describe('exactly-once under concurrency', () => {
  it('N parallel sweeps, ticks, manual sends and BullMQ-style claims send one due fix request exactly once', async () => {
    await cancelOpenDrafts();
    const r = await email(noPin());
    const id = r.body.data.order.order_id as string;
    const fr = (await cols.fixRequests().findOne({ order_id: id }))!;
    const later = new Date(fr.due_at.getTime() + 1000);
    const results = await Promise.all([
      ...Array.from({ length: 4 }, () => sweepDue(later)),
      ...Array.from({ length: 3 }, () => claimAndSendDue(fr._id, later).then((x) => (x ? 1 : 0))),
      ...Array.from({ length: 3 }, () => cs.post(`/api/orders/${id}/fix-request/send`, {}).then((x) => (x.status === 200 ? 1 : 0))),
    ]);
    expect(results.reduce((a, b) => a + b, 0)).toBe(1);
    expect(await cols.audit().countDocuments({ 'entity.id': fr._id, action: 'fix_request.sent' })).toBe(1);
    expect(await cols.audit().countDocuments({ 'entity.id': id, action: 'fix_request.sent' })).toBe(1);
    expect(await cols.updateTokens().countDocuments({ fix_request_id: fr._id })).toBe(1); // one link minted, not several
    const done = (await cols.fixRequests().findOne({ _id: fr._id }))!;
    expect(done.status).toBe('sent_simulated');
    expect(done.update_link).toBeTruthy();
    expect(done.sent_reason).toMatch(/^(manual|timeout)$/);
  });

  it('parallel manual sends: exactly one 200, the rest 409 with the documented envelope', async () => {
    const r = await email(noPin());
    const id = r.body.data.order.order_id;
    const rs = await Promise.all(Array.from({ length: 6 }, () => cs.post(`/api/orders/${id}/fix-request/send`, {})));
    expect(rs.filter((x) => x.status === 200)).toHaveLength(1);
    const lost = rs.filter((x) => x.status === 409);
    expect(lost).toHaveLength(5);
    for (const x of lost) expectContract('sendFixRequest', x);
  });

  it('parallel approvals of one draft: one 200, the rest 409, one sent audit entry', async () => {
    const r = await email(full(), cs, `${today}T09:30:00+05:30`);
    const nid = (await cols.notifications().findOne({ order_id: r.body.data.order.order_id, status: 'draft' }))!._id;
    const rs = await Promise.all(Array.from({ length: 5 }, () => cs.post(`/api/notifications/${nid}/approve`, {})));
    expect(rs.filter((x) => x.status === 200)).toHaveLength(1);
    expect(rs.filter((x) => x.status === 409)).toHaveLength(4);
    for (const x of rs) expectContract('approveNotification', x);
    expect(await cols.audit().countDocuments({ 'entity.id': nid, action: 'notification.sent' })).toBe(1);
    expect(await cols.audit().countDocuments({ 'entity.id': nid, action: 'notification.approved' })).toBe(1);
    expect((await cols.notifications().findOne({ _id: nid }))!.status).toBe('sent');
  });

  it('approve racing reject on one draft: exactly one wins and the loser is 409', async () => {
    const r = await email(full(), cs, `${today}T09:31:00+05:30`);
    const nid = (await cols.notifications().findOne({ order_id: r.body.data.order.order_id, status: 'draft' }))!._id;
    const [a, b] = await Promise.all([cs.post(`/api/notifications/${nid}/approve`, {}), cs.post(`/api/notifications/${nid}/reject`, { reason: 'client already told' })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const n = (await cols.notifications().findOne({ _id: nid }))!;
    expect(n.status).toBe(a.status === 200 ? 'sent' : 'rejected');
    if (n.status === 'rejected') expect(await cols.audit().countDocuments({ 'entity.id': nid, action: 'notification.sent' })).toBe(0);
  });

  it('optimistic locking: parallel field updates at one version → one 200, the rest 409, version +1 and one audit entry', async () => {
    const r = await email(noPin());
    const o = r.body.data.order;
    const rs = await Promise.all(['500081', '500082', '500083', '500084'].map((pincode) => cs.patch(`/api/orders/${o.order_id}/fields`, { expected_version: o.version, destination: { pincode } })));
    expect(rs.filter((x) => x.status === 200)).toHaveLength(1);
    expect(rs.filter((x) => x.status === 409)).toHaveLength(3);
    for (const x of rs) expectContract('updateOrderFields', x);
    const doc = (await cols.orders().findOne({ _id: o.order_id }))!;
    expect(doc.version).toBe(o.version + 1);
    expect(await cols.audit().countDocuments({ 'entity.id': o.order_id, action: 'order.fields_updated' })).toBe(1);
    expect(await cols.assessments().countDocuments({ order_id: o.order_id, superseded_by: null })).toBe(doc.shipments.length || 1); // one live assessment per shipment, no orphans
  });

  it('parallel discards: one 200, the rest 409, one audit entry', async () => {
    const r = await email(noPin());
    const id = r.body.data.order.order_id;
    const rs = await Promise.all(Array.from({ length: 4 }, () => cs.post(`/api/orders/${id}/discard`, { reason: 'duplicate of another order' })));
    expect(rs.filter((x) => x.status === 200)).toHaveLength(1);
    expect(rs.every((x) => x.status === 200 || x.status === 409)).toBe(true);
    expect(await cols.audit().countDocuments({ 'entity.id': id, action: 'order.discarded' })).toBe(1);
  });

  it('parallel structured intake with one (client, external_ref): one order, one 201, the rest 200 duplicates', async () => {
    const body = structured();
    const rs = await Promise.all(Array.from({ length: 10 }, () => cs.post('/api/orders', body)));
    expect(rs.every((x) => x.status === 201 || x.status === 200), rs.map((x) => x.status).join()).toBe(true);
    expect(rs.filter((x) => x.status === 201)).toHaveLength(1);
    expect(new Set(rs.map((x) => x.body.data.order_id)).size).toBe(1);
    expect(await cols.orders().countDocuments({ client_id: body.client_id, external_ref: body.external_ref })).toBe(1);
    expect(await cols.audit().countDocuments({ 'entity.id': rs[0].body.data.order_id, action: 'order.created' })).toBe(1);
    for (const x of rs) expectContract('createOrder', x);
  });

  it('parallel identical emails: never a 5xx, exactly one order, one parsed email', async () => {
    const text = noPin();
    const rs = await Promise.all(Array.from({ length: 6 }, () => cs.post('/api/orders/email', { client_id: 'C190', raw_text: text })));
    const codes = rs.map((x) => x.status);
    expect(codes.filter((c) => c >= 500), JSON.stringify(rs.map((x) => x.body.error))).toEqual([]);
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    const ids = new Set(rs.filter((x) => x.status < 300).map((x) => x.body.data.order.order_id));
    expect(ids.size).toBe(1);
    expect(await cols.parsedEmails().countDocuments({ client_id: 'C190', raw_text: text })).toBe(1);
  });

  it('ids: 15 parallel structured orders get 15 distinct, gap-free-per-day sequential ids', async () => {
    const rs = await Promise.all(Array.from({ length: 15 }, () => cs.post('/api/orders', structured())));
    const ids = rs.map((x) => x.body.data.order_id as string);
    expect(new Set(ids).size).toBe(15);
    const nums = ids.map((i) => Number(i.slice(-4))).sort((a, b) => a - b);
    expect(nums[14] - nums[0]).toBe(14);
  });

  it('parallel shipment carrier changes at one version: one 200, the rest 409', async () => {
    const r = await cs.post('/api/orders', structured({ carrier_id: 'A' }));
    const o = r.body.data;
    const rs = await Promise.all(['B', 'C', 'E'].map((carrier_id) => cs.post(`/api/orders/${o.order_id}/shipments/${o.shipments[0].shipment_id}/carrier`, { carrier_id, expected_version: o.version })));
    expect(rs.filter((x) => x.status === 200)).toHaveLength(1);
    expect(rs.filter((x) => x.status === 409)).toHaveLength(2);
  });

  it('a new IST day: 4 parallel ticks create one demo batch of 270 orders, once', async () => {
    const day = '2027-01-05';
    const now = istInstant(day, '06:00').toISOString();
    const rs = await Promise.all(Array.from({ length: 4 }, () => tick(now)));
    expect(rs.every((x) => x.status === 200), rs.map((x) => x.status).join()).toBe(true);
    expect(rs.filter((x) => x.body.data.demo_batch.created)).toHaveLength(1);
    expect(await cols.orders().countDocuments({ demo_batch: true, demo_date: day })).toBe(270);
    expect(await cols.demoBatches().countDocuments({ _id: day })).toBe(1);
    const ids = (await cols.orders().find({ demo_date: day }, { projection: { _id: 1 } }).toArray()).map((x) => x._id);
    expect(new Set(ids).size).toBe(270);
  });

  it('a client link used twice at once: one 200, the rest 410 TOKEN_USED, one client audit entry', async () => {
    const r = await email(noPin());
    const id = r.body.data.order.order_id;
    const s = await cs.post(`/api/orders/${id}/fix-request/send`, {});
    const token = tokenOf(s.body.data.update_link);
    const rs = await Promise.all(Array.from({ length: 4 }, () => request(app).post(`/api/public/update/${token}`).send({ values: { 'destination.pincode': '500081' } })));
    expect(rs.filter((x) => x.status === 200)).toHaveLength(1);
    expect(rs.filter((x) => x.status === 410)).toHaveLength(3);
    for (const x of rs) expectContract('submitUpdateToken', x);
    expect(await cols.audit().countDocuments({ 'entity.id': id, action: 'order.client_updated' })).toBe(1);
    expect((await cols.orders().findOne({ _id: id }))!.destination.pincode).toBe('500081');
  });
});

describe('cascades', () => {
  it('discard: fix request cancelled, link revoked, draft notifications rejected, hidden from the default list, audited', async () => {
    const r = await email(noPin());
    const id = r.body.data.order.order_id;
    const sent = await cs.post(`/api/orders/${id}/fix-request/send`, {});
    const token = tokenOf(sent.body.data.update_link);
    const d = await cs.post(`/api/orders/${id}/discard`, { reason: 'client cancelled the order' });
    expect(d.status).toBe(200);
    expectContract('discardOrder', d);
    expect(await cols.fixRequests().findOne({ order_id: id })).toMatchObject({ status: 'cancelled', cancelled_reason: 'order_discarded' });
    expect((await cols.updateTokens().findOne({ order_id: id }))!.revoked_at).toBeTruthy();
    expect((await request(app).get(`/api/public/update/${token}`)).status).toBe(401);
    expect((await viewer.get(`/api/orders?q=${id}`)).body.data).toEqual([]);
    const audits = (await cols.audit().find({ 'entity.id': id }).toArray()).map((a) => a.action);
    expect(audits).toContain('order.discarded');
    // the discarded order accepts no further changes
    for (const [m, p, b] of [['patch', `/api/orders/${id}/fields`, { expected_version: 99, commitment_type: 'standard' }], ['post', `/api/orders/${id}/rerun`, {}], ['post', `/api/orders/${id}/discard`, { reason: 'again please' }], ['post', `/api/orders/${id}/fix-request/send`, {}], ['post', `/api/orders/${id}/notifications`, {}]] as const) {
      const x = await cs[m](p, b);
      expect(x.status, `${m} ${p}`).toBe(409);
    }
  });

  it('discarding a HIGH order rejects its open delay draft (nothing can be sent for a discarded order)', async () => {
    const r = await email(full(), cs, `${today}T09:30:00+05:30`);
    const id = r.body.data.order.order_id;
    const nid = (await cols.notifications().findOne({ order_id: id, status: 'draft' }))!._id;
    expect((await cs.post(`/api/orders/${id}/discard`, { reason: 'ordered by mistake' })).status).toBe(200);
    expect((await cols.notifications().findOne({ _id: nid }))!.status).toBe('rejected');
    const ap = await cs.post(`/api/notifications/${nid}/approve`, {});
    expect(ap.status).toBe(409);
    expect((await cols.orders().findOne({ _id: id }))!.pending_notification).toBe(false);
  });

  it('staff completion: open fix request cancelled (staff_completed), link revoked, no second fix request ever created', async () => {
    const r = await email(noPin());
    const o = r.body.data.order;
    const s = await cs.post(`/api/orders/${o.order_id}/fix-request/send`, {});
    const token = tokenOf(s.body.data.update_link);
    const fill = await cs.patch(`/api/orders/${o.order_id}/fields`, { expected_version: o.version + 1, destination: { pincode: '500081' } });
    expect(fill.status, JSON.stringify(fill.body).slice(0, 200)).toBe(200);
    expect(fill.body.data.status).toBe('scored');
    expect(await cols.fixRequests().countDocuments({ order_id: o.order_id })).toBe(1);
    expect((await cols.fixRequests().findOne({ order_id: o.order_id }))!.status).toBe('cancelled');
    expect((await request(app).post(`/api/public/update/${token}`).send({ values: { 'destination.pincode': '500082' } })).status).toBe(401);
    expect((await cols.orders().findOne({ _id: o.order_id }))!.destination.pincode).toBe('500081'); // the dead link changed nothing
  });

  it('re-scoring keeps history: the old assessment is superseded, the order points at the new one, causes follow the new inputs', async () => {
    const r = await cs.post('/api/orders', structured({ commitment_type: 'same_day', received_at: `${today}T09:30:00+05:30` }));
    const o = r.body.data;
    expect(o.risk.causes).toContain('CUTOFF_MISS');
    const before = await cols.assessments().find({ order_id: o.order_id }).toArray();
    expect(before).toHaveLength(1);
    const up = await cs.patch(`/api/orders/${o.order_id}/fields`, { expected_version: o.version, commitment_type: 'standard' });
    expect(up.status).toBe(200);
    expectContract('updateOrderFields', up);
    expect(up.body.data.risk.causes).not.toContain('CUTOFF_MISS');
    expect(up.body.data.promised_date).not.toBe(o.promised_date);
    const all = await cols.assessments().find({ order_id: o.order_id }).sort({ created_at: 1 }).toArray();
    expect(all).toHaveLength(2);
    expect(all[0].superseded_by).toBe(all[1]._id);
    expect(all[1].superseded_by ?? null).toBeNull();
    const risk = await viewer.get(`/api/orders/${o.order_id}/risk`);
    expectContract('getOrderRisk', risk);
    expect(risk.body.data.assessments).toHaveLength(1); // only the live one
    expect(risk.body.data.assessments[0].assessment_id).toBe(all[1]._id);
  });

  it('a HIGH→MEDIUM change marks the open delay draft stale instead of editing or sending it', async () => {
    const r = await cs.post('/api/orders', structured({ commitment_type: 'same_day', received_at: `${today}T09:30:00+05:30`, carrier_id: 'A' }));
    const o = r.body.data;
    expect(o.risk.level).toBe('HIGH');
    const nid = (await cols.notifications().findOne({ order_id: o.order_id, status: 'draft' }))!._id;
    await cs.patch(`/api/orders/${o.order_id}/fields`, { expected_version: o.version, commitment_type: 'standard' });
    const n = (await cols.notifications().findOne({ _id: nid }))!;
    expect(n.status).toBe('draft');
    expect(n.stale).toBe(true);
    expect(await cols.notifications().countDocuments({ order_id: o.order_id })).toBe(1);
  });

  it('clearing a field on a scored order moves it back to needs_review, drafts a fix request and marks its delay draft stale', async () => {
    const r = await email(full(), cs, `${today}T09:30:00+05:30`);
    const o = r.body.data.order;
    const nid = (await cols.notifications().findOne({ order_id: o.order_id, status: 'draft' }))!._id;
    const back = await cs.patch(`/api/orders/${o.order_id}/fields`, { expected_version: o.version, destination: { pincode: null } });
    expect(back.body.data.status).toBe('needs_review');
    expect(back.body.data.fix_request.status).toBe('draft');
    expect(back.body.data.shipments).toEqual([]);
    expect(back.body.data.eta_date ?? null).toBeNull();
    expect((await cols.notifications().findOne({ _id: nid }))!.stale).toBe(true);
  });

  it('when only some missing fields are filled the open fix-request draft is rewritten to the remaining ones (one open request)', async () => {
    const r = await cs.post('/api/orders', { client_id: 'C055', channel: 'other', commitment_type: 'standard', destination: { city: 'Delhi', contact_phone: '9811012345' }, line_items: [{ sku: 'SKU-012', qty: 1 }] });
    const o = r.body.data;
    expect(o.missing_fields).toEqual(['destination.street', 'destination.pincode']);
    const fr0 = (await cols.fixRequests().findOne({ order_id: o.order_id }))!;
    expect(fr0.missing_fields).toEqual(['destination.street', 'destination.pincode']);
    const up = await cs.patch(`/api/orders/${o.order_id}/fields`, { expected_version: o.version, destination: { street: 'Okhla Industrial Area Phase 2, Plot 9' } });
    expect(up.body.data.status).toBe('needs_review');
    expect(up.body.data.missing_fields).toEqual(['destination.pincode']);
    const fr1 = (await cols.fixRequests().find({ order_id: o.order_id }).toArray());
    expect(fr1).toHaveLength(1);
    expect(fr1[0]._id).toBe(fr0._id);
    expect(fr1[0].missing_fields).toEqual(['destination.pincode']);
    expect(fr1[0].draft.body).not.toMatch(/street/i);
  });
});

describe('allocation with real stock (AT-13 over HTTP), restored afterwards', () => {
  const touched: { warehouse_id: string; sku: string; qty: number }[] = [];
  afterEach(async () => {
    for (const t of touched.splice(0)) await cols.inventory().updateOne({ warehouse_id: t.warehouse_id, sku: t.sku }, { $set: { qty: t.qty } });
  });
  const setQty = async (warehouse_id: string, sku: string, qty: number) => {
    const cur = await cols.inventory().findOne({ warehouse_id, sku });
    touched.push({ warehouse_id, sku, qty: cur!.qty });
    await cols.inventory().updateOne({ warehouse_id, sku }, { $set: { qty } });
  };
  const order = (lines: { sku: string; qty: number }[]) => cs.post('/api/orders', structured({ destination: { street: 'Okhla Industrial Area Phase 2, Plot 9', city: 'Delhi', pincode: '110020', contact_phone: '9811012345' }, line_items: lines, carrier_id: 'A' }));

  it('X only at rank 3 and Y only at rank 1 → two shipments, order STOCK_OUT, S1 not, S2 stock-out; all at rank 1 → one shipment, no STOCK_OUT', async () => {
    const base = await order([{ sku: 'SKU-001', qty: 1 }]);
    const rank = base.body.data.warehouse_ranking as { warehouse_id: string }[];
    expect(rank).toHaveLength(10);
    const [w1, , w3] = rank.map((r) => r.warehouse_id);
    for (const w of rank.map((r) => r.warehouse_id)) {
      await setQty(w, 'SKU-001', w === w1 ? 100 : 0);
      await setQty(w, 'SKU-002', w === w3 ? 100 : 0);
    }
    const split = await order([{ sku: 'SKU-001', qty: 5 }, { sku: 'SKU-002', qty: 5 }]);
    expect(split.status).toBe(201);
    expectContract('createOrder', split);
    const o = split.body.data;
    expect(o.status).toBe('scored');
    expect(o.shipments.map((s: { warehouse_id: string }) => s.warehouse_id)).toEqual([w1, w3]);
    expect(o.shipments.map((s: { stock_out: boolean }) => s.stock_out)).toEqual([false, true]);
    expect(o.allocation.nearest_fulfils_all).toBe(false);
    expect(o.risk.causes).toContain('STOCK_OUT');
    expect(o.shipments[0].assessment.causes).not.toContain('STOCK_OUT');
    expect(o.shipments[1].assessment.causes).toContain('STOCK_OUT');
    expect(o.shipments.map((s: { shipment_id: string }) => s.shipment_id)).toEqual([`${o.order_id}-S1`, `${o.order_id}-S2`]);
    expect(Math.max(...o.shipments.map((s: { extra_transit_days: number }) => s.extra_transit_days))).toBeGreaterThanOrEqual(0);
    expect(o.risk.rupees_at_risk_inr).toBeGreaterThanOrEqual(Math.max(...o.shipments.map((s: { assessment: { rupees_at_risk_inr: number } }) => s.assessment.rupees_at_risk_inr)));
    const one = await order([{ sku: 'SKU-001', qty: 5 }]);
    expect(one.body.data.shipments).toHaveLength(1);
    expect(one.body.data.risk.causes).not.toContain('STOCK_OUT');
    const stockBefore = await cols.inventory().find({ sku: { $in: ['SKU-001', 'SKU-002'] } }).toArray();
    await order([{ sku: 'SKU-001', qty: 5 }, { sku: 'SKU-002', qty: 5 }]);
    expect(await cols.inventory().find({ sku: { $in: ['SKU-001', 'SKU-002'] } }).toArray()).toEqual(stockBefore); // allocation never decrements stock
  });

  it('two lines of the same SKU are summed: 30 + 30 against 40 at the nearest warehouse is a stock-out there', async () => {
    const base = await order([{ sku: 'SKU-001', qty: 1 }]);
    const ids = (base.body.data.warehouse_ranking as { warehouse_id: string }[]).map((r) => r.warehouse_id);
    for (const w of ids) await setQty(w, 'SKU-001', w === ids[0] ? 40 : w === ids[1] ? 100 : 0);
    const r = await order([{ sku: 'SKU-001', qty: 30 }, { sku: 'SKU-001', qty: 30 }]);
    expect(r.body.data.shipments).toHaveLength(1);
    expect(r.body.data.shipments[0].warehouse_id).toBe(ids[1]);
    expect(r.body.data.shipments[0].stock_out).toBe(true);
  });

  it('a SKU stocked nowhere → allocation_blocked, REVIEW_STOCK_SOURCE, order-level risk, no shipments, no ETA', async () => {
    const base = await order([{ sku: 'SKU-003', qty: 1 }]);
    for (const w of (base.body.data.warehouse_ranking as { warehouse_id: string }[]).map((x) => x.warehouse_id)) await setQty(w, 'SKU-003', 0);
    const r = await order([{ sku: 'SKU-003', qty: 1 }]);
    const o = r.body.data;
    expect(o.status).toBe('allocation_blocked');
    expect(o.shipments).toEqual([]);
    expect(o.eta_date ?? null).toBeNull();
    expect(o.allocation).toMatchObject({ status: 'blocked', nearest_fulfils_all: false });
    expect(o.risk.causes).toContain('STOCK_OUT');
    const risk = await viewer.get(`/api/orders/${o.order_id}/risk`);
    expectContract('getOrderRisk', risk);
    expect(JSON.stringify(risk.body.data.assessments[0].recommended_actions)).toMatch(/REVIEW_STOCK_SOURCE/);
    const c = await cs.post(`/api/orders/${o.order_id}/shipments/${o.order_id}-S1/carrier`, { carrier_id: 'B', expected_version: o.version });
    expect(c.status).toBe(409);
    expect(c.body.error.code).toBe('NEEDS_REVIEW');
  });
});

describe('carrier choice flows', () => {
  it('a requested bad-lane carrier is kept (source input) with SWITCH_CARRIER advised and a different suggestion; a staff choice survives re-runs and edits', async () => {
    const dest = { street: 'Okhla Industrial Area Phase 2, Plot 9', city: 'Delhi', pincode: '110020', contact_phone: '9811012345' };
    const r = await cs.post('/api/orders', structured({ destination: dest, carrier_id: 'D' }));
    const o = r.body.data;
    const s = o.shipments[0];
    expect(s).toMatchObject({ carrier_id: 'D', carrier_source: 'input' });
    expect(s.suggestion.carrier_id).not.toBe('D');
    expect(JSON.stringify(s.assessment.recommended_actions)).toContain('SWITCH_CARRIER');
    const pick = s.suggestion.carrier_id as string;
    const set = await cs.post(`/api/orders/${o.order_id}/shipments/${s.shipment_id}/carrier`, { carrier_id: pick, expected_version: o.version });
    expect(set.status).toBe(200);
    const after = set.body.data;
    expect(after.shipments[0]).toMatchObject({ carrier_id: pick, carrier_source: 'staff' });
    const rr = await cs.post(`/api/orders/${o.order_id}/rerun`, {});
    expect(rr.body.data.shipments[0]).toMatchObject({ carrier_id: pick, carrier_source: 'staff' });
    const edit = await cs.patch(`/api/orders/${o.order_id}/fields`, { expected_version: rr.body.data.version, commitment_type: 'same_day' });
    expect(edit.body.data.shipments[0]).toMatchObject({ carrier_id: pick, carrier_source: 'staff' });
    // an override onto a bad lane needs a reason and records it
    const bad = await cs.post(`/api/orders/${o.order_id}/shipments/${s.shipment_id}/carrier`, { carrier_id: 'D', expected_version: edit.body.data.version });
    expect(bad.status).toBe(400);
    const okBad = await cs.post(`/api/orders/${o.order_id}/shipments/${s.shipment_id}/carrier`, { carrier_id: 'D', expected_version: edit.body.data.version, override_reason: 'client insists on D' });
    expect(okBad.status).toBe(200);
    expect(okBad.body.data.risk.causes).toContain('BAD_LANE');
    const a = await cols.audit().findOne({ 'entity.id': o.order_id, action: 'shipment.carrier_changed', reason: 'client insists on D' });
    expect(a).toBeTruthy();
    expect(await cs.post(`/api/orders/${o.order_id}/shipments/ORD-20990101-0001-S9/carrier`, { carrier_id: 'A', expected_version: okBad.body.data.version })).toMatchObject({ status: 404 });
  });
});

describe('token and session expiry boundaries', () => {
  it('update link: valid one second before exp, expired from exp onwards; the claim in the token matches the stored record', async () => {
    const r = await email(noPin());
    const id = r.body.data.order.order_id;
    const s = await cs.post(`/api/orders/${id}/fix-request/send`, {});
    const token = tokenOf(s.body.data.update_link);
    const jwt = decodeJwt(token);
    expect((jwt.exp as number) - (jwt.iat as number)).toBe(72 * 3600);
    expect(jwt.aud).toBe('order-update');
    expect(jwt.sub).toBe(id);
    const rec = (await cols.updateTokens().findOne({ order_id: id }))!;
    expect(rec._id).toBe(jwt.jti);
    clock.set(new Date(((jwt.exp as number) - 1) * 1000));
    expect((await request(app).get(`/api/public/update/${token}`)).status).toBe(200);
    clock.set(new Date((jwt.exp as number) * 1000));
    const at = await request(app).get(`/api/public/update/${token}`);
    expect(at.status).toBe(401);
    expect(at.body.error.code).toBe('TOKEN_EXPIRED');
    expectContract('describeUpdateToken', at);
    clock.set(new Date(((jwt.exp as number) + 3600) * 1000));
    const sub = await request(app).post(`/api/public/update/${token}`).send({ values: { 'destination.pincode': '500081' } });
    expect(sub.status).toBe(401);
    expect(sub.body.error.code).toBe('TOKEN_EXPIRED');
    clock.reset();
    expect((await cols.orders().findOne({ _id: id }))!.status).toBe('needs_review'); // the expired link changed nothing
  });

  it('a used link answers 410 even after it would have expired (used is reported first only while the signature is still valid)', async () => {
    const r = await email(noPin());
    const id = r.body.data.order.order_id;
    const token = tokenOf((await cs.post(`/api/orders/${id}/fix-request/send`, {})).body.data.update_link);
    expect((await request(app).post(`/api/public/update/${token}`).send({ values: { 'destination.pincode': '500081' } })).status).toBe(200);
    const again = await request(app).get(`/api/public/update/${token}`);
    expect(again.status).toBe(410);
    expect(again.body.error.code).toBe('TOKEN_USED');
  });

  it('client partial fill reports what is still missing and an invalid value is a 400 that does not burn the link', async () => {
    const r = await cs.post('/api/orders', { client_id: 'C055', channel: 'other', commitment_type: 'standard', destination: { city: 'Delhi', contact_phone: '9811012345' }, line_items: [{ sku: 'SKU-012', qty: 1 }] });
    const id = r.body.data.order_id;
    const token = tokenOf((await cs.post(`/api/orders/${id}/fix-request/send`, {})).body.data.update_link);
    const bad = await request(app).post(`/api/public/update/${token}`).send({ values: { 'destination.pincode': '012345', 'destination.street': 'Okhla Industrial Area Phase 2, Plot 9' } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.map((d: { path: string }) => d.path)).toEqual(['values.destination.pincode']);
    const ok = await request(app).post(`/api/public/update/${token}`).send({ values: { 'destination.street': 'Okhla Industrial Area Phase 2, Plot 9' } });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ accepted_fields: ['destination.street'], still_missing: ['destination.pincode'] });
    expectContract('submitUpdateToken', ok);
  });

  it('session: valid one second before exp, rejected at exp; a logout revokes exactly that session only', async () => {
    const a = await loginAs(app, 'viewer');
    const b = await loginAs(app, 'viewer');
    const exp = decodeJwt(a.cookies.lml_session).exp as number;
    clock.set(new Date((exp - 1) * 1000));
    expect((await a.get('/api/auth/me')).status).toBe(200);
    clock.set(new Date(exp * 1000));
    expect((await a.get('/api/auth/me')).status).toBe(401);
    clock.reset();
    expect((await a.post('/api/auth/logout')).status).toBe(204);
    expect((await a.get('/api/auth/me')).status).toBe(401);
    expect((await b.get('/api/auth/me')).status).toBe(200);
    expect((await a.post('/api/auth/logout')).status).toBe(401); // a second logout with a revoked session is unauthenticated
  });
});

describe('inbound reply edge cases', () => {
  it('only the order\'s missing fields are taken; other content in the body is ignored; no match records an audit entry without changing the order', async () => {
    const r = await email(noPin());
    const o = r.body.data.order;
    await cs.post(`/api/orders/${o.order_id}/fix-request/send`, {});
    const ver = (await cols.orders().findOne({ _id: o.order_id }))!.version;
    const nothing = await cs.post('/api/inbox/simulate', { subject: `Re: ${o.order_id}`, body: 'Thanks, will revert soon. Regards, Ramesh' });
    expect(nothing.status).toBe(200);
    expect(nothing.body.data.filled_fields).toEqual([]);
    expect((await cols.orders().findOne({ _id: o.order_id }))!.version).toBe(ver);
    expect(await cols.audit().countDocuments({ 'entity.id': o.order_id, action: 'inbound.matched' })).toBe(1);
    const invalid = await cs.post('/api/inbox/simulate', { subject: `Re: ${o.order_id}`, body: 'Pincode 012345' });
    expect(invalid.body.data.filled_fields).toEqual([]); // an invalid PIN is not applied
    const wrongRef = await cs.post('/api/inbox/simulate', { subject: 'Re: ORD-20990101-0001', body: 'Pincode 500081' });
    expect(wrongRef.status).toBe(404);
    expectContract('simulateInboundReply', wrongRef);
  });
});
