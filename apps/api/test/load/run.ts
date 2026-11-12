// @ts-nocheck (autocannon ships no types; standalone script, not part of the build)
// Light load smoke (autocannon) on listOrders, intake (createOrder) and the public headline, against an in-process
// server on an ephemeral port and the lml_test database. Run after the suite: `npm run load`.
// Env is set by the caller (see README "Load smoke"); each public request uses its own X-Forwarded-For so the
// per-IP limiter (60/min) is not what is being measured.
import type { AddressInfo } from 'node:net';
import autocannon from 'autocannon';
import { createApp } from '../../src/app';
import { closeDb, connectDb } from '../../src/db/client';
import { closeRedis } from '../../src/redis/client';

const base = process.env.LOAD_BASE;
async function main() {
  await connectDb();
  const server = createApp({ sweepOnRequest: false }).listen(0);
  const url = base ?? `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' }, body: JSON.stringify({ email: 'viewer@lastmilelabs.example', password: process.env.SEED_PASSWORD_VIEWER }) });
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  let n = 0;
  const run = async (name: string, opts: autocannon.Options) => {
    const r = await autocannon({ ...(opts.amount ? {} : { duration: 10 }), ...opts });
    const non2xx = r.non2xx;
    console.log(JSON.stringify({ name, connections: opts.connections, requests: r.requests.total, rps: Math.round(r.requests.average), p50_ms: r.latency.p50, p97_5_ms: r.latency.p97_5, p99_ms: r.latency.p99, max_ms: r.latency.max, non2xx, status: r.statusCodeStats, errors: r.errors, timeouts: r.timeouts }));
  };
  await run('listOrders page_size=25', { url: `${url}/api/orders?page_size=25&status=scored`, connections: 10, headers: { cookie } });
  await run('listOrders q search', { url: `${url}/api/orders?q=hyder`, connections: 10, headers: { cookie } });
  await run('public headline', {
    url: `${url}/api/public/headline`,
    connections: 10,
    requests: [{ setupRequest: (req: { headers?: Record<string, string> }) => { n++; req.headers = { ...req.headers, 'x-forwarded-for': `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}` }; return req; } }],
  } as autocannon.Options);
  await run('intake POST /api/orders', {
    url: `${url}/api/orders`,
    method: 'POST',
    connections: 5,
    amount: 3000, // order ids are ORD-YYYYMMDD-NNNN: a day holds at most 9,999 orders (see api-test.md, finding B-04)
    headers: { authorization: `Bearer ${process.env.INTAKE_API_TOKEN}`, 'content-type': 'application/json' },
    requests: [{ setupRequest: (req: { body?: string }) => { req.body = JSON.stringify({ client_id: 'C055', channel: 'api', external_ref: `LOAD-${Date.now()}-${++n}`, commitment_type: 'standard', destination: { street: 'No. 42, Peenya Industrial Area', city: 'Bengaluru', pincode: '560058', contact_phone: '9845011223' }, line_items: [{ sku: 'SKU-012', qty: 1 }] }); return req; } }],
  } as autocannon.Options);
  server.close();
  await closeRedis();
  await closeDb();
}
main().catch((e) => { console.error(e); process.exit(1); });
