// AT-26 rules versioning (runs last: it re-scores every open order). v2 = v1 values with a later cutoff so the
// re-score is observable; v1 is re-activated afterwards.
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cols } from '../src/db/client';
import { RULES_V1 } from '../src/db/migrations/003-rules-v1';
import { waitForRecompute } from '../src/services/rules';
import { type Client, expectContract, loginAs, setupApp, teardown } from './helpers';

let app: Express;
let admin: Client;
let cs: Client;
let viewer: Client;
beforeAll(async () => {
  app = await setupApp();
  admin = await loginAs(app, 'admin');
  cs = await loginAs(app, 'cs_agent');
  viewer = await loginAs(app, 'viewer');
});
afterAll(teardown);

describe('AT-26 create and activate a rules version', () => {
  it('only admin creates/activates; exactly one active; open orders re-scored under v2; old assessments superseded', async () => {
    const { version: _v, notes: _n, ...values } = RULES_V1;
    void _v, _n;
    const body = { ...values, version: 'v2', notes: 'Test: same as v1 with a 09:00 cutoff' , cutoff_hour: 9 };
    expect((await viewer.post('/api/rules', body)).status).toBe(403);
    expect((await cs.post('/api/rules', body)).status).toBe(403);
    const created = await admin.post('/api/rules', body);
    expect(created.status).toBe(201);
    expectContract('createRules', created);
    expect(created.body.data.active).toBe(false);
    const dup = await admin.post('/api/rules', body);
    expect(dup.status).toBe(409);
    expect((await admin.post('/api/rules', { ...body, version: 'v3', extra: 1 })).status).toBe(400);

    const mk = await cs.post('/api/orders', {
      client_id: 'C055',
      channel: 'api',
      external_ref: `AT26-${Date.now()}`,
      commitment_type: 'standard',
      destination: { street: 'Plot 22, Guindy Industrial Estate', city: 'Chennai', pincode: '600032', contact_phone: '9840123456' },
      line_items: [{ sku: 'SKU-012', qty: 1 }],
    });
    expect(mk.status).toBe(201);
    const open = await cols.orders().findOne({ _id: mk.body.data.order_id });
    expect(open!.status).toBe('scored');
    const oldIds = open!.shipments.map((s) => s.assessment_id).filter(Boolean) as string[];

    expect((await cs.post('/api/rules/v2/activate', {})).status).toBe(403);
    const act = await admin.post('/api/rules/v2/activate', {});
    expect(act.status).toBe(202);
    expectContract('activateRules', act);
    await waitForRecompute();
    expect(await cols.rules().countDocuments({ active: true })).toBe(1);
    expect((await cols.rules().findOne({ active: true }))!.version).toBe('v2');
    expect((await cols.rules().findOne({ _id: 'v2' }))!.recompute_status).toBe('done');

    const after = await cols.orders().findOne({ _id: open!._id });
    expect(after!.risk!.rules_version).toBe('v2');
    const fresh = await cols.assessments().find({ _id: { $in: after!.shipments.map((s) => s.assessment_id!).filter(Boolean) } }).toArray();
    expect(fresh.every((a) => a.rules_version === 'v2')).toBe(true);
    const old = await cols.assessments().find({ _id: { $in: oldIds } }).toArray();
    expect(old.every((a) => a.rules_version === 'v1' && !!a.superseded_by)).toBe(true);
    const list = await viewer.get('/api/rules');
    expectContract('listRules', list);
    expect(list.body.data.map((r: { version: string; active: boolean }) => `${r.version}:${r.active}`)).toEqual(['v1:false', 'v2:true']);
    const summary = await viewer.get('/api/insights/summary');
    expect(summary.status).toBe(200);
    expect(summary.body.meta.rules_version).toBe('v2');

    expect((await admin.post('/api/rules/v2/activate', {})).status).toBe(409);
    expect((await admin.post('/api/rules/v9/activate', {})).status).toBe(404);
    // restore v1
    expect((await admin.post('/api/rules/v1/activate', {})).status).toBe(202);
    await waitForRecompute();
    expect((await cols.rules().findOne({ active: true }))!.version).toBe('v1');
  }, 300_000);
});
