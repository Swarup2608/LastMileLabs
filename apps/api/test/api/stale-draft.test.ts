// R-NOTIFY staleness (verification G5): a delay draft goes stale when the facts its text was written from change,
// including when ONLY the set of causes changes (level and ETA unchanged, e.g. BAD_LANE removed by a carrier switch).
// A stale draft cannot be approved/sent; it must be redrafted from the current facts.
// Orders are received on the previous IST day at 10:00 (after the 08:00 cutoff) so the suite does not depend on the
// time of day it runs at.
import type { Express } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cols } from '../../src/db/client';
import { addDays, istDate, istInstant } from '../../src/domain';
import { resetRateLimits } from '../../src/middleware/rate-limit';
import { draftFactsChanged } from '../../src/services/pipeline';
import { type Client, expectContract, loginAs, setupApp, teardown } from '../helpers';

let app: Express;
let cs: Client;
beforeAll(async () => {
  app = await setupApp();
  cs = await loginAs(app, 'cs_agent');
});
afterAll(teardown);
beforeEach(async () => {
  await resetRateLimits();
});

let seq = 0;
const uniq = () => `${Date.now()}-${++seq}`;
const yesterdayAfterCutoff = istInstant(addDays(istDate(new Date()), -1), '10:00').toISOString();
// Delhi (North) + carrier D = BAD_LANE; same_day received after cutoff = CUTOFF_MISS → HIGH → one auto draft
const demoOrder = () =>
  cs.post('/api/orders', {
    client_id: 'C190',
    channel: 'api',
    external_ref: `STALE-${uniq()}`,
    commitment_type: 'same_day',
    carrier_id: 'D',
    received_at: yesterdayAfterCutoff,
    destination: { street: '14 Connaught Place', city: 'Delhi', pincode: '110001', contact_phone: '9811012345' },
    line_items: [{ sku: 'SKU-001', qty: 6 }],
  });

async function highOrderWithDraft() {
  const r = await demoOrder();
  expect(r.status).toBe(201);
  const o = r.body.data;
  expect(o.risk.level).toBe('HIGH');
  expect(o.risk.causes).toEqual(expect.arrayContaining(['CUTOFF_MISS', 'BAD_LANE']));
  const draft = (await cols.notifications().findOne({ order_id: o.order_id, status: 'draft' }))!;
  expect(draft).toBeTruthy();
  expect(draft.stale).toBe(false);
  expect(draft.facts.causes).toContain('BAD_LANE');
  return { o, draft };
}

describe('draftFactsChanged', () => {
  const base = { causes: ['CUTOFF_MISS', 'BAD_LANE'] as const, promised_date: '2026-12-14', eta_date: '2026-12-16', risk_level: 'HIGH' as const };
  it('ignores cause order and duplicates', () => {
    expect(draftFactsChanged({ ...base, causes: ['CUTOFF_MISS', 'BAD_LANE'] }, { ...base, causes: ['BAD_LANE', 'CUTOFF_MISS', 'BAD_LANE'] })).toEqual([]);
  });
  it('reports a cause set change even when level, promised date and ETA are unchanged', () => {
    expect(draftFactsChanged({ ...base, causes: ['CUTOFF_MISS', 'BAD_LANE'] }, { ...base, causes: ['CUTOFF_MISS'] })).toEqual(['causes']);
    expect(draftFactsChanged({ ...base, causes: ['CUTOFF_MISS'] }, { ...base, causes: ['CUTOFF_MISS', 'STOCK_OUT'] })).toEqual(['causes']);
  });
  it('reports promised date, ETA and level changes', () => {
    expect(draftFactsChanged({ ...base, causes: [...base.causes] }, { causes: [...base.causes], promised_date: '2026-12-15', eta_date: null, risk_level: 'MEDIUM' })).toEqual(['promised_date', 'eta_date', 'risk_level']);
  });
});

describe('a delay draft goes stale when only the risk causes change', () => {
  it('switching off the bad-lane carrier (same level, same ETA) marks the open draft stale; approve is refused and nothing is sent', async () => {
    const { o, draft } = await highOrderWithDraft();
    const s = o.shipments[0];
    const pick = s.suggestion.carrier_id as string;
    expect(pick).not.toBe('D');
    const set = await cs.post(`/api/orders/${o.order_id}/shipments/${s.shipment_id}/carrier`, { carrier_id: pick, expected_version: o.version });
    expect(set.status).toBe(200);
    const after = set.body.data;
    // the scenario: only the causes changed
    expect(after.risk.level).toBe(o.risk.level);
    expect(after.eta_date).toBe(o.eta_date);
    expect(after.promised_date).toBe(o.promised_date);
    expect(after.risk.causes).not.toContain('BAD_LANE');

    const n = (await cols.notifications().findOne({ _id: draft._id }))!;
    expect(n.status).toBe('draft');
    expect(n.stale).toBe(true);
    expect(await cols.notifications().countDocuments({ order_id: o.order_id })).toBe(1); // flagged, not duplicated

    const list = await cs.get('/api/notifications?status=draft&page_size=100');
    expect(list.body.data.find((x: { notification_id: string }) => x.notification_id === draft._id)?.stale).toBe(true);

    const ap = await cs.post(`/api/notifications/${draft._id}/approve`);
    expect(ap.status).toBe(409);
    expect(ap.body.error.code).toBe('CONFLICT');
    expect(ap.body.error.details).toMatchObject({ reason: 'STALE_DRAFT' });
    expectContract('approveNotification', ap);
    const still = (await cols.notifications().findOne({ _id: draft._id }))!;
    expect(still).toMatchObject({ status: 'draft', approved_by: null, sent_at: null });
    expect(await cols.audit().countDocuments({ 'entity.id': draft._id, action: { $in: ['notification.approved', 'notification.sent'] } })).toBe(0);

    // editing the text does not clear the flag: the facts snapshot is still outdated
    const ed = await cs.patch(`/api/notifications/${draft._id}`, { body: `${draft.draft.body}\n(edited)` });
    expect(ed.status).toBe(200);
    expect(ed.body.data.stale).toBe(true);
    expect((await cs.post(`/api/notifications/${draft._id}/approve`)).status).toBe(409);
  });

  it('redraft (reject the stale draft, draft anew) builds the notice from the current causes and that one can be approved', async () => {
    const { o, draft } = await highOrderWithDraft();
    const s = o.shipments[0];
    const set = await cs.post(`/api/orders/${o.order_id}/shipments/${s.shipment_id}/carrier`, { carrier_id: s.suggestion.carrier_id, expected_version: o.version });
    expect(set.status).toBe(200);
    expect((await cols.notifications().findOne({ _id: draft._id }))!.stale).toBe(true);

    expect((await cs.post(`/api/notifications/${draft._id}/reject`, { reason: 'Stale: redrafted from current facts' })).status).toBe(200);
    const nd = await cs.post(`/api/orders/${o.order_id}/notifications`, {});
    expect(nd.status).toBe(201);
    expect(nd.body.data.stale).toBe(false);
    expect(nd.body.data.facts.causes).not.toContain('BAD_LANE');
    expect(nd.body.data.draft.body).not.toMatch(/bad lane/i);

    const ap = await cs.post(`/api/notifications/${nd.body.data.notification_id}/approve`);
    expect(ap.status).toBe(200);
    expect(ap.body.data.status).toBe('sent');
  });

  it('a re-run that changes nothing leaves the draft fresh and approvable', async () => {
    const { o, draft } = await highOrderWithDraft();
    const rr = await cs.post(`/api/orders/${o.order_id}/rerun`, {});
    expect(rr.status).toBe(200);
    expect(rr.body.data.risk.causes).toEqual(o.risk.causes);
    expect((await cols.notifications().findOne({ _id: draft._id }))!.stale).toBe(false);
    const ap = await cs.post(`/api/notifications/${draft._id}/approve`);
    expect(ap.status).toBe(200);
    expect(ap.body.data.status).toBe('sent');
  });

  it('approve re-checks the draft facts against the live order even if the flag was never set, and persists the flag', async () => {
    const { draft } = await highOrderWithDraft();
    // simulate a draft whose snapshot no longer matches the order without the pipeline having flagged it
    await cols.notifications().updateOne({ _id: draft._id }, { $set: { 'facts.causes': ['CUTOFF_MISS'] } });
    const ap = await cs.post(`/api/notifications/${draft._id}/approve`);
    expect(ap.status).toBe(409);
    expect(ap.body.error.details).toMatchObject({ reason: 'STALE_DRAFT', changed: ['causes'] });
    const n = (await cols.notifications().findOne({ _id: draft._id }))!;
    expect(n).toMatchObject({ status: 'draft', stale: true });
  });
});
