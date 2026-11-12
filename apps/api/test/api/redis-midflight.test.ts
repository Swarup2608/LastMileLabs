// Redis dying while requests are in flight: a real redis-server child on a private port is killed mid-burst.
// Every request must still succeed (rate limits and caches fall back), and health must turn degraded.
import { type ChildProcess, spawn } from 'node:child_process';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeRedis, configureRedis, redisStatus } from '../../src/redis/client';
import { type Client, loginAs, setupApp, teardown } from '../helpers';

const PORT = 6391;
let proc: ChildProcess | null = null;
let app: Express;
let cs: Client;
const up = async () => {
  proc = spawn('redis-server', ['--port', String(PORT), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  for (let i = 0; i < 50 && redisStatus() !== 'ok'; i++) await new Promise((r) => setTimeout(r, 100));
};
beforeAll(async () => {
  app = await setupApp();
  configureRedis(`redis://127.0.0.1:${PORT}`);
  await up();
  cs = await loginAs(app, 'cs_agent');
});
afterAll(async () => {
  proc?.kill('SIGKILL');
  await closeRedis();
  configureRedis(null);
  await teardown();
});

describe('Redis killed mid-burst', () => {
  it('is ok while up, then no request fails while it is killed, and health reports degraded', async () => {
    expect(redisStatus()).toBe('ok');
    expect((await request(app).get('/api/health')).body.data.redis).toBe('ok');
    const burst = (n: number) => Promise.all(Array.from({ length: n }, (_, i) => (i % 2 ? cs.get('/api/insights/summary') : request(app).get('/api/public/headline').set('X-Forwarded-For', `10.50.${i}.1`))));
    const inflight = burst(60);
    proc!.kill('SIGKILL');
    const during = await inflight;
    expect(during.filter((r) => r.status >= 500).map((r) => r.status)).toEqual([]);
    for (let i = 0; i < 4; i++) expect((await burst(10)).filter((r) => r.status >= 500)).toEqual([]);
    const h = await request(app).get('/api/health');
    expect(h.status).toBe(200);
    expect(h.body.data.redis).toBe('degraded');
    const login = await request(app).post('/api/auth/login').set('Origin', 'http://localhost:3000').set('X-Forwarded-For', '10.51.0.1').send({ email: 'viewer@lastmilelabs.example', password: process.env.SEED_PASSWORD_VIEWER });
    expect(login.status).toBe(200);
  });
});
