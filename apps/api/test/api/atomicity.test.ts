// Regression tests for half-done writes: a failure after the atomic claim must release it (fix-request send, update link).
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cols } from '../../src/db/client';
import { conflict } from '../../src/lib/errors';

const fail = vi.hoisted(() => ({ mint: 0, reprocess: 0 }));
vi.mock('../../src/tokens/update-token', async (orig) => {
  const m = await orig<typeof import('../../src/tokens/update-token')>();
  return { ...m, mintUpdateToken: (...a: Parameters<typeof m.mintUpdateToken>) => (fail.mint-- > 0 ? Promise.reject(new Error('boom')) : m.mintUpdateToken(...a)) };
});
vi.mock('../../src/services/orders', async (orig) => {
  const m = await orig<typeof import('../../src/services/orders')>();
  return { ...m, reprocess: (...a: Parameters<typeof m.reprocess>) => (fail.reprocess-- > 0 ? Promise.reject(conflict('changed')) : m.reprocess(...a)) };
});
import { type Client, loginAs, setupApp, teardown } from '../helpers';

let app: Express;
let cs: Client;
beforeAll(async () => {
  app = await setupApp();
  cs = await loginAs(app, 'cs_agent');
});
afterAll(teardown);
const mk = async () => (await cs.post('/api/orders/email', { client_id: 'C190', raw_text: `Subject: Order\n\nPO ${Date.now()}\n\nShip to:\nPlot 14, Road No. 2, HITEC City, Madhapur\nHyderabad\nContact: 98490 12345\n\nItems:\n- 2 x Corrugated Box Medium\n\nStandard delivery` })).body.data.order.order_id as string;

describe('regression: claim released when the follow-up write fails', () => {
  it('a failed link mint leaves the fix request a retryable draft, and the retry then succeeds', async () => {
    const id = await mk();
    fail.mint = 1;
    const bad = await cs.post(`/api/orders/${id}/fix-request/send`, {});
    expect(bad.status).toBe(500);
    expect(await cols.fixRequests().findOne({ order_id: id })).toMatchObject({ status: 'draft', sent_at: null, update_link: null });
    const ok = await cs.post(`/api/orders/${id}/fix-request/send`, {});
    expect(ok.status).toBe(200);
    expect(ok.body.data.update_link).toMatch(/\/update\//);
  });
  it('a failed re-score on submit does not burn the client link', async () => {
    const id = await mk();
    const token = String((await cs.post(`/api/orders/${id}/fix-request/send`, {})).body.data.update_link).split('/update/')[1];
    fail.reprocess = 1;
    const bad = await request(app).post(`/api/public/update/${token}`).send({ values: { 'destination.pincode': '500081' } });
    expect(bad.status).toBe(409);
    const ok = await request(app).post(`/api/public/update/${token}`).send({ values: { 'destination.pincode': '500081' } });
    expect(ok.status).toBe(200);
  });
});
