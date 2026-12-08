// Stage 8 drift check: MSW mock responses (apps/web/mocks) vs the contract AND vs the real API.
//  1. every mock response is validated against openapi.yaml (documented status + schema), same rules as roundtrip.mjs;
//  2. for each read, the set of JSON key paths in the mock body is diffed against the real API body.
// Usage (API reachable through the web origin):
//   cd apps/web && WEB_BASE=http://localhost:3100 npx tsx ../../tests/e2e/integration/drift.mts
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(process.cwd(), '..', '..');
const require = createRequire(join(ROOT, 'package.json'));
const { parse } = require('yaml');
const { Ajv2020 } = require('ajv/dist/2020.js');
const addFormats = require('ajv-formats');
if (existsSync(join(ROOT, '.env'))) process.loadEnvFile(join(ROOT, '.env'));
const BASE = (process.env.WEB_BASE ?? 'http://localhost:3100').replace(/\/$/, '');

// ---- minimal browser shim for the mock session (document.cookie) and flags (localStorage)
const jar = new Map<string, string>();
(globalThis as any).document = {
  get cookie() { return [...jar].map(([k, v]) => `${k}=${v}`).join('; '); },
  set cookie(c: string) {
    const [kv, ...attrs] = c.split(';');
    const i = kv.indexOf('=');
    const k = kv.slice(0, i).trim(); const v = kv.slice(i + 1).trim();
    if (!v || attrs.some((a) => /max-age=0\b/i.test(a))) jar.delete(k); else jar.set(k, v);
  },
};
(globalThis as any).location = new URL(BASE);
const { handleMockRequest } = await import('../../../apps/web/mocks/fetch');

const spec = parse(readFileSync(join(ROOT, '.forge/contracts/openapi.yaml'), 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(spec, 'oas');
const esc = (s: string) => s.replace(/~/g, '~0').replace(/\//g, '~1');
const ops = Object.entries<any>(spec.paths).flatMap(([p, item]) =>
  Object.entries<any>(item).filter(([m]) => ['get', 'post', 'patch'].includes(m)).map(([m, op]) => ({ id: op.operationId as string, method: m.toUpperCase(), path: p, op, re: new RegExp(`^${p.replace(/\{[^}]+\}/g, '[^/]+')}$`) })),
);
function check(method: string, path: string, status: number, body: unknown): string[] {
  const o = ops.find((x) => x.method === method && x.re.test(path));
  if (!o) return ['no contract operation'];
  let r = o.op.responses[String(status)];
  if (!r) return [`status ${status} undocumented`];
  let ptr = `oas#/paths/${esc(o.path)}/${o.method.toLowerCase()}/responses/${status}`;
  if (r.$ref) { ptr = `oas${r.$ref}`; r = r.$ref.replace(/^#\//, '').split('/').reduce((a: any, k: string) => a[k], spec); }
  if (!r.content?.['application/json']) return [];
  const v = ajv.compile({ $ref: `${ptr}/content/application~1json/schema` });
  return v(body) ? [] : [ajv.errorsText(v.errors?.slice(0, 4))];
}
const keyPaths = (v: unknown, pre = '', out = new Set<string>()): Set<string> => {
  if (Array.isArray(v)) { for (const x of v.slice(0, 50)) keyPaths(x, `${pre}[]`, out); return out; }
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { const p = pre ? `${pre}.${k}` : k; out.add(p); keyPaths(x, p, out); }
  return out;
};

const mock = async (method: string, path: string, body?: unknown) => {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  const csrf = jar.get('lml_csrf'); if (csrf && method !== 'GET') h['X-CSRF-Token'] = decodeURIComponent(csrf);
  const res = await handleMockRequest(new Request(`http://mock.local${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) };
};
let realCookie = '';
const real = async (method: string, path: string, body?: unknown) => {
  const h: Record<string, string> = { Origin: BASE, 'Content-Type': 'application/json', Cookie: realCookie };
  const csrf = /lml_csrf=([^;]+)/.exec(realCookie)?.[1]; if (csrf && method !== 'GET') h['X-CSRF-Token'] = decodeURIComponent(csrf);
  const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
  if (set.length) realCookie = set.join('; ');
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) };
};

const rows: { path: string; mockOk: boolean; mockProblems: string[]; onlyReal: string[]; onlyMock: string[] }[] = [];
let failures = 0;

await mock('POST', '/api/auth/login', { email: 'admin@lastmilelabs.example', password: 'mock-password-123' });
await real('POST', '/api/auth/login', { email: 'admin@lastmilelabs.example', password: process.env.SEED_PASSWORD_ADMIN });

const firstMockOrder = (await mock('GET', '/api/orders?page_size=5')).body?.data?.[0]?.order_id;
const firstRealOrder = (await real('GET', '/api/orders?page_size=5')).body?.data?.[0]?.order_id;
const reads: [string, string?][] = [
  ['/api/auth/me'], ['/api/health'], ['/api/public/headline'], ['/api/reference'], ['/api/clients?limit=20'],
  ['/api/orders?page_size=25'], ['/api/orders?scope=today&risk_level=HIGH,MEDIUM&sort=rupees_at_risk_desc'], ['/api/orders?status=needs_review&sort=due_at_asc'],
  ['/api/orders/{mock}', '/api/orders/{real}'], ['/api/orders/{mock}/risk', '/api/orders/{real}/risk'],
  ['/api/audit?entity_type=order&entity_id={mock}', '/api/audit?entity_type=order&entity_id={real}'],
  ['/api/inventory/check?warehouses=W1,W2&lines=SKU-001:5'], ['/api/notifications'],
  ['/api/insights/summary'], ['/api/insights/carrier-region'], ['/api/insights/clients-at-risk'], ['/api/insights/today'], ['/api/insights/integrity'], ['/api/rules'],
];
for (const [mp, rp] of reads) {
  const m = await mock('GET', mp.replace('{mock}', firstMockOrder));
  const r = await real('GET', (rp ?? mp).replace('{real}', firstRealOrder));
  const mockProblems = check('GET', mp.split('?')[0].replace('{mock}', firstMockOrder), m.status, m.body);
  if (m.status !== r.status) mockProblems.push(`status mock ${m.status} vs real ${r.status}`);
  const mk = keyPaths(m.body); const rk = keyPaths(r.body);
  const ignore = (k: string) => /^meta\.request_id$/.test(k);
  const onlyReal = [...rk].filter((k) => !mk.has(k) && !ignore(k));
  const onlyMock = [...mk].filter((k) => !rk.has(k) && !ignore(k));
  if (mockProblems.length) failures++;
  rows.push({ path: mp, mockOk: !mockProblems.length, mockProblems, onlyReal, onlyMock });
  console.log(`${mockProblems.length ? 'FAIL' : 'ok  '} ${mp}${mockProblems.length ? `\n      ${mockProblems.join('\n      ')}` : ''}${onlyReal.length ? `\n      keys only in REAL: ${onlyReal.slice(0, 12).join(', ')}` : ''}${onlyMock.length ? `\n      keys only in MOCK: ${onlyMock.slice(0, 12).join(', ')}` : ''}`);
}
// mutations: validate mock responses only (real ones are covered by roundtrip.mjs)
const sim = await mock('POST', '/api/simulate', { enforce_cutoff: true, fix_addresses_pct: 100, stock_fix_pct: 100, block_bad_lanes: true, fix_route_deviation: false });
const muts: [string, string, { status: number; body: unknown }][] = [['POST', '/api/simulate', sim]];
const em = await mock('POST', '/api/orders/email', { client_id: 'C263', channel: 'email', raw_text: 'Please send 20 Steel storage rack tomorrow. Deliver to: Plot 9, Koramangala, Bengaluru' });
muts.push(['POST', '/api/orders/email', em]);
const nid = (em.body as any)?.data?.order?.order_id;
if (nid) {
  muts.push(['POST', `/api/orders/${nid}/fix-request/send`, await mock('POST', `/api/orders/${nid}/fix-request/send`)]);
  muts.push(['POST', '/api/inbox/simulate', await mock('POST', '/api/inbox/simulate', { subject: `Re: ${nid}`, body: 'Pincode 560038' })]);
}
const drafts = (await mock('GET', '/api/notifications?status=draft')).body?.data ?? [];
if (drafts[0]) {
  muts.push(['PATCH', `/api/notifications/${drafts[0].notification_id}`, await mock('PATCH', `/api/notifications/${drafts[0].notification_id}`, { subject: 'Your order update' })]);
  muts.push(['POST', `/api/notifications/${drafts[0].notification_id}/approve`, await mock('POST', `/api/notifications/${drafts[0].notification_id}/approve`)]);
}
if (drafts[1]) muts.push(['POST', `/api/notifications/${drafts[1].notification_id}/reject`, await mock('POST', `/api/notifications/${drafts[1].notification_id}/reject`, { reason: 'redraft please' })]);
if (firstMockOrder) {
  muts.push(['POST', `/api/orders/${firstMockOrder}/rerun`, await mock('POST', `/api/orders/${firstMockOrder}/rerun`)]);
  muts.push(['POST', `/api/orders/${firstMockOrder}/notifications`, await mock('POST', `/api/orders/${firstMockOrder}/notifications`)]);
}
muts.push(['POST', '/api/orders/email', await mock('POST', '/api/orders/email', { client_id: 'C263', raw_text: '' })]);
muts.push(['GET', '/api/orders/ORD-20991231-9999', await mock('GET', '/api/orders/ORD-20991231-9999')]);
for (const [m, p, r] of muts) {
  const problems = check(m, p, r.status, r.body);
  if (problems.length) failures++;
  rows.push({ path: `${m} ${p} → ${r.status}`, mockOk: !problems.length, mockProblems: problems, onlyReal: [], onlyMock: [] });
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${m} ${p} → ${r.status}${problems.length ? `\n      ${problems.join('\n      ')}` : ''}`);
}
if (process.env.DRIFT_OUT) writeFileSync(process.env.DRIFT_OUT, JSON.stringify(rows, null, 1)); // optional
console.log(`\nmock responses off-contract: ${failures}`);
process.exit(failures ? 1 : 0);
