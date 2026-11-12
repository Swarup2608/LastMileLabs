// Degraded dependencies: Redis configured but unreachable must never fail a request (rate limits fall back to
// memory, insights fall back to Mongo, fix-request timers fall back to the sweep). LLM is off throughout (D-15).
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cols } from '../../src/db/client';
import { scheduleFixRequest } from '../../src/jobs/queue';
import { closeRedis, configureRedis, redisStatus } from '../../src/redis/client';
import { sweepDue } from '../../src/services/fix-requests';
import { type Client, expectContract, loginAs, setupApp, teardown } from '../helpers';

let app: Express;
let cs: Client;
beforeAll(async () => {
  app = await setupApp();
  configureRedis('redis://127.0.0.1:1'); // nothing listens on port 1
  cs = await loginAs(app, 'cs_agent');
});
afterAll(async () => {
  await closeRedis();
  configureRedis(null);
  await teardown();
});

describe('Redis down', () => {
  it('health says redis degraded; staff and public reads still succeed', async () => {
    expect(redisStatus()).toBe('degraded');
    const h = await request(app).get('/api/health');
    expect(h.status).toBe(200);
    expectContract('getHealth', h);
    expect(h.body.data.redis).toBe('degraded');
    expect((await cs.get('/api/insights/summary')).status).toBe(200);
    expect((await request(app).get('/api/public/headline')).status).toBe(200);
  });

  it('a fix-request timer cannot be queued, and the in-process sweep still sends it once', async () => {
    const r = await cs.post('/api/orders/email', {
      client_id: 'C263',
      raw_text: `Ship to:\nShop 4, IDA Balanagar\nHyderabad\nContact: 9849056789\n\nItems:\n- 3 x LED Bulb 9W\n\nstandard\nRef ${Date.now()}`,
    });
    expect(r.status).toBe(201);
    const fr = await cols.fixRequests().findOne({ order_id: r.body.data.order.order_id, status: 'draft' });
    await expect(scheduleFixRequest(fr!._id, fr!.due_at)).resolves.toBeUndefined();
    const later = new Date(fr!.due_at.getTime() + 1000);
    expect(await sweepDue(later)).toBeGreaterThanOrEqual(1);
    expect((await cols.fixRequests().findOne({ _id: fr!._id }))!.status).toBe('sent_simulated');
    // idempotent: a second sweep (or a late BullMQ job) cannot send it again
    expect(await sweepDue(later)).toBe(0);
    expect(await cols.audit().countDocuments({ action: 'fix_request.sent', 'entity.id': fr!._id })).toBe(1);
  });
});
