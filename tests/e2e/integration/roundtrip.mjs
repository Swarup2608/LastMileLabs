// Stage 8 integration round-trip: every contract operation called through the WEB origin (Next rewrite /api/* → API),
// with real cookies, Origin and CSRF, exactly as the browser does. Each request body is validated against the
// operation's requestBody schema and each response against the documented status + schema in openapi.yaml.
// No test overlay: the contract is used as written.
//
// Usage (both apps running, see .forge/reports/integration.md):
//   WEB_BASE=http://localhost:3100 node tests/e2e/integration/roundtrip.mjs
// Reads SEED_PASSWORD_*, INTAKE_API_TOKEN and TICK_SECRET from the root .env. Never prints secrets.
// Mutates data (creates orders, approves notices, creates + activates a rules version): run it on a scratch DB.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const require = createRequire(join(ROOT, 'package.json'));
const { parse } = require('yaml');
const { Ajv2020 } = require('ajv/dist/2020.js');
const addFormats = require('ajv-formats');
if (existsSync(join(ROOT, '.env'))) process.loadEnvFile(join(ROOT, '.env'));

const BASE = (process.env.WEB_BASE ?? 'http://localhost:3100').replace(/\/$/, '');
const OUT = process.env.ROUNDTRIP_OUT; // optional JSON results file; nothing is written by default
const spec = parse(readFileSync(join(ROOT, '.forge/contracts/openapi.yaml'), 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(spec, 'oas');
const esc = (s) => s.replace(/~/g, '~0').replace(/\//g, '~1');
const deref = (ref) => ref.replace(/^#\//, '').split('/').reduce((o, k) => o[k.replace(/~1/g, '/').replace(/~0/g, '~')], spec);

const ops = Object.entries(spec.paths).flatMap(([p, item]) =>
  Object.entries(item)
    .filter(([m]) => ['get', 'post', 'patch', 'put', 'delete'].includes(m))
    .map(([m, op]) => ({ id: op.operationId, method: m.toUpperCase(), path: p, op, re: new RegExp(`^${p.replace(/\{[^}]+\}/g, '[^/]+')}$`) })),
);
const opOf = (method, path) => ops.find((o) => o.method === method && o.re.test(path));
const cache = new Map();
function validator(o, kind, status) {
  const k = `${o.id}:${kind}:${status}`;
  if (cache.has(k)) return cache.get(k);
  let v = null;
  if (kind === 'req') {
    if (o.op.requestBody?.content?.['application/json']) v = ajv.compile({ $ref: `oas#/paths/${esc(o.path)}/${o.method.toLowerCase()}/requestBody/content/application~1json/schema` });
  } else {
    let r = o.op.responses[String(status)];
    let ptr = `oas#/paths/${esc(o.path)}/${o.method.toLowerCase()}/responses/${status}`;
    if (r?.$ref) { ptr = `oas${r.$ref}`; r = deref(r.$ref); }
    if (r?.content?.['application/json']) v = ajv.compile({ $ref: `${ptr}/content/application~1json/schema` });
  }
  cache.set(k, v);
  return v;
}

// ---------------------------------------------------------------- tiny cookie-jar client
class Session {
  constructor(name) { this.name = name; this.jar = new Map(); }
  get cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  absorb(res) {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [kv, ...attrs] = c.split(';');
      const i = kv.indexOf('=');
      const k = kv.slice(0, i).trim(); const v = kv.slice(i + 1).trim();
      const expired = attrs.some((a) => /max-age=0\b/i.test(a) || /expires=thu, 01 jan 1970/i.test(a));
      if (expired || v === '') this.jar.delete(k); else this.jar.set(k, v);
    }
  }
}

const rows = [];
const covered = new Set();
let fails = 0;
/** Calls BASE+path; checks status ∈ expect, documented status, response schema, request schema. */
async function call(s, method, path, { body, expect = [200], headers = {}, csrf = true, label = '', raw = false } = {}) {
  const o = opOf(method, path.split('?')[0]);
  const h = { Origin: BASE, Accept: 'application/json', ...headers };
  if (s?.cookie) h.Cookie = s.cookie;
  if (s && csrf && method !== 'GET' && s.jar.get('lml_csrf')) h['X-CSRF-Token'] = decodeURIComponent(s.jar.get('lml_csrf'));
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const problems = [];
  if (o && body !== undefined && !raw) {
    const rv = validator(o, 'req', 0);
    if (rv && !rv(body)) problems.push(`request body off-contract: ${ajv.errorsText(rv.errors)}`);
  }
  let res; let json = null; const t0 = Date.now();
  try {
    res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  } catch (e) {
    problems.push(`network: ${e.message}`);
  }
  if (res) {
    s?.absorb(res);
    const txt = await res.text();
    try { json = txt ? JSON.parse(txt) : null; } catch { json = txt; }
    if (!expect.includes(res.status)) problems.push(`status ${res.status}, expected ${expect.join('|')}: ${JSON.stringify(json).slice(0, 240)}`);
    if (!o) problems.push('no contract operation for this method+path');
    else {
      const documented = Object.keys(o.op.responses);
      if (!documented.includes(String(res.status))) problems.push(`status ${res.status} undocumented for ${o.id} (documented ${documented.join(',')})`);
      const v = validator(o, 'res', res.status);
      if (v && !v(json)) problems.push(`response off-contract: ${ajv.errorsText(v.errors?.slice(0, 4))}`);
      if (res.status >= 400 && !(json && json.error && json.error.code && json.error.message)) problems.push('error response is not the {error:{code,message}} envelope');
    }
  }
  const ok = problems.length === 0;
  if (!ok) fails++;
  if (o && ok) covered.add(o.id);
  rows.push({ op: o?.id ?? '?', who: s?.name ?? 'anon', method, path: path.replace(/(update\/)[^/?]+/, '$1<token>'), status: res?.status ?? 0, ms: Date.now() - t0, label, ok, problems });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${String(res?.status ?? 0).padEnd(3)} ${(s?.name ?? 'anon').padEnd(8)} ${(o?.id ?? '?').padEnd(24)} ${method} ${path.replace(/(update\/)[^/?]+/, '$1<token>').slice(0, 70)} ${label}${ok ? '' : `\n      ${problems.join('\n      ')}`}`);
  return { status: res?.status ?? 0, body: json, res };
}

const EMAILS = { viewer: 'viewer@lastmilelabs.example', cs_agent: 'cs@lastmilelabs.example', admin: 'admin@lastmilelabs.example' };
const PW = { viewer: process.env.SEED_PASSWORD_VIEWER, cs_agent: process.env.SEED_PASSWORD_CS_AGENT, admin: process.env.SEED_PASSWORD_ADMIN };
async function login(role) {
  const s = new Session(role);
  const r = await call(s, 'POST', '/api/auth/login', { body: { email: EMAILS[role], password: PW[role] }, label: 'login' });
  if (r.status !== 200) throw new Error(`login ${role} failed: ${r.status}`);
  if (!s.jar.get('lml_session') || !s.jar.get('lml_csrf')) { fails++; console.log(`FAIL cookies after login: ${[...s.jar.keys()].join(',')}`); }
  return s;
}

// ================================================================ public + auth
const anon = new Session('anon');
await call(null, 'GET', '/api/health');
const head = await call(null, 'GET', '/api/public/headline');
await call(null, 'GET', '/api/auth/me', { expect: [401], label: 'signed out' });
await call(null, 'GET', '/api/orders', { expect: [401], label: 'no session' });
await call(anon, 'POST', '/api/auth/login', { body: { email: 'not-an-email', password: 'x' }, expect: [400], raw: true, label: 'bad email' });
await call(anon, 'POST', '/api/auth/login', { body: { email: EMAILS.viewer, password: 'wrong-password-123' }, expect: [401], label: 'wrong password' });
await call(null, 'POST', '/api/auth/login', { body: { email: EMAILS.viewer, password: 'wrong-password-123' }, headers: { Origin: 'http://evil.example' }, expect: [403], label: 'foreign Origin' });
await call(null, 'GET', '/api/public/update/not-a-real-token', { expect: [401], label: 'invalid token' });

const viewer = await login('viewer');
const cs = await login('cs_agent');
const admin = await login('admin');
for (const s of [viewer, cs, admin]) {
  const me = await call(s, 'GET', '/api/auth/me');
  if (me.body?.data?.role !== s.name) { fails++; console.log(`FAIL getMe role ${me.body?.data?.role} for ${s.name}`); }
}

// ================================================================ reads (viewer) — every screen's load calls
const ref = await call(viewer, 'GET', '/api/reference');
await call(viewer, 'GET', '/api/clients?limit=20', { label: 'S-03 picker, empty q' });
const cl = await call(viewer, 'GET', '/api/clients?q=Ash&limit=20', { label: 'S-03 picker, q' });
await call(viewer, 'GET', '/api/insights/today', { label: 'S-01' });
const dash = await call(viewer, 'GET', '/api/orders?scope=today&risk_level=HIGH,MEDIUM&sort=rupees_at_risk_desc&page_size=10', { label: 'S-01 at-risk' });
await call(viewer, 'GET', '/api/insights/summary', { label: 'S-01' });
await call(viewer, 'GET', '/api/insights/carrier-region', { label: 'S-01' });
const p1 = await call(viewer, 'GET', '/api/orders?page=1&page_size=25', { label: 'S-02 page 1' });
const p2 = await call(viewer, 'GET', '/api/orders?page=2&page_size=25', { label: 'S-02 page 2' });
{
  const a = new Set((p1.body?.data ?? []).map((o) => o.order_id));
  const overlap = (p2.body?.data ?? []).filter((o) => a.has(o.order_id)).length;
  const m = p1.body?.meta ?? {};
  const pagingOk = overlap === 0 && m.page === 1 && m.page_size === 25 && typeof m.total === 'number' && (p2.body?.meta?.page === 2);
  rows.push({ op: 'listOrders', who: 'viewer', method: 'GET', path: 'pagination invariants', status: 200, label: `total=${m.total}, overlap=${overlap}`, ok: pagingOk, problems: pagingOk ? [] : ['pagination meta or page overlap wrong'] });
  if (!pagingOk) fails++;
  console.log(`${pagingOk ? 'PASS' : 'FAIL'} pagination meta ${JSON.stringify(m)} overlap=${overlap}`);
}
const sample = p1.body?.data?.[0];
if (sample) {
  const q = sample.order_id.slice(0, 12).toLowerCase();
  const sr = await call(viewer, 'GET', `/api/orders?q=${encodeURIComponent(q)}`, { label: 'S-02 search by id prefix (lower case)' });
  const hit = (sr.body?.data ?? []).every((o) => o.order_id.toLowerCase().startsWith(q) || o.client_name?.toLowerCase().startsWith(q) || o.destination_city?.toLowerCase().startsWith(q));
  if (!hit) { fails++; console.log('FAIL q search returned non-matching rows'); }
  await call(viewer, 'GET', `/api/orders?q=${encodeURIComponent('Bengal')}`, { label: 'S-02 search by city' });
  await call(viewer, 'GET', `/api/orders?q=${encodeURIComponent('(.*')}`, { label: 'S-02 search regex metachar is literal' });
}
await call(viewer, 'GET', '/api/orders?status=bogus', { expect: [400], label: 'bad filter' });
await call(viewer, 'GET', '/api/orders?page_size=1000', { expect: [400], label: 'page_size over max' });
await call(viewer, 'GET', '/api/orders?q=', { expect: [400], label: 'empty q' });
const review = await call(viewer, 'GET', '/api/orders?status=needs_review&sort=due_at_asc&page_size=50', { label: 'S-05' });
const anyId = dash.body?.data?.[0]?.order_id ?? sample?.order_id;
const order = await call(viewer, 'GET', `/api/orders/${anyId}`, { label: 'S-04' });
await call(viewer, 'GET', `/api/orders/${anyId}/risk`, { label: 'S-04' });
await call(viewer, 'GET', `/api/audit?entity_type=order&entity_id=${anyId}&page_size=50`, { label: 'S-04 timeline' });
await call(viewer, 'GET', '/api/orders/ORD-20991231-9999', { expect: [404], label: 'S-04 unknown' });
await call(viewer, 'GET', '/api/orders/not-an-id', { expect: [400, 404], label: 'S-04 malformed id' });
{
  const wh = (order.body?.data?.warehouse_ranking ?? []).slice(0, 3).map((w) => w.warehouse_id).join(',');
  const lines = (order.body?.data?.line_items ?? []).map((l) => `${l.sku}:${l.qty}`).join(',');
  if (wh && lines) await call(viewer, 'GET', `/api/inventory/check?warehouses=${wh}&lines=${encodeURIComponent(lines)}`, { label: 'S-04 stock view' });
}
await call(viewer, 'GET', '/api/inventory/check?warehouses=W99&lines=SKU-001:1', { expect: [400], label: 'bad warehouse' });
const notes = await call(viewer, 'GET', '/api/notifications?status=draft', { label: 'S-06 drafts' });
await call(viewer, 'GET', '/api/notifications', { label: 'S-06 history' });
await call(viewer, 'GET', '/api/insights/clients-at-risk', { label: 'S-08' });
await call(viewer, 'GET', '/api/insights/integrity', { label: 'S-09' });
await call(viewer, 'GET', '/api/rules', { label: 'S-10' });
await call(viewer, 'POST', '/api/simulate', { body: { enforce_cutoff: true, fix_addresses_pct: 100, stock_fix_pct: 100, block_bad_lanes: true, fix_route_deviation: false }, label: 'S-07 (viewer, CSRF ok)' });
await call(viewer, 'POST', '/api/simulate', { body: { fix_addresses_pct: 101 }, expect: [400], raw: true, label: 'S-07 out of range' });
await call(viewer, 'POST', '/api/simulate', { body: {}, csrf: false, expect: [403], label: 'S-07 without CSRF' });

// ================================================================ role gating (server authz)
const clientId = cl.body?.data?.[0]?.client_id ?? 'C190';
await call(viewer, 'POST', '/api/orders/email', { body: { client_id: clientId, raw_text: 'viewer should not create' }, expect: [403], label: 'viewer write' });
await call(viewer, 'POST', `/api/orders/${anyId}/notifications`, { expect: [403], label: 'viewer write' });
await call(cs, 'POST', '/api/rules', { body: {}, raw: true, expect: [403], label: 'cs_agent cannot create rules' });

// ================================================================ S-03 intake (cs_agent)
const tag = Date.now().toString(36);
const em = await call(cs, 'POST', '/api/orders/email', { body: { client_id: clientId, channel: 'email', raw_text: `Ref ${tag}. Please send 20 Steel storage rack tomorrow. Deliver to: Plot 9, Koramangala, Bengaluru` }, expect: [201], label: 'S-03 free text, no pincode' });
const nrId = em.body?.data?.order?.order_id;
await call(cs, 'POST', '/api/orders/email', { body: { client_id: clientId, channel: 'email', raw_text: `Ref ${tag}. Please send 20 Steel storage rack tomorrow. Deliver to: Plot 9, Koramangala, Bengaluru` }, expect: [200], label: 'S-03 duplicate → 200 already received' });
const city = ref.body?.data?.cities?.find((c) => c.city === 'Hyderabad') ?? ref.body?.data?.cities?.[0];
const sku = ref.body?.data?.skus?.[0]?.sku;
const structured = {
  client_id: clientId, channel: 'api', external_ref: `S8-${tag}`, commitment_type: 'standard',
  destination: { street: '12 Banjara Hills Road', city: city?.city, pincode: '500034', contact_phone: '9845012345' },
  line_items: [{ sku, qty: 2 }],
};
const so = await call(cs, 'POST', '/api/orders', { body: structured, expect: [201], label: 'S-03 structured' });
await call(cs, 'POST', '/api/orders', { body: structured, expect: [200], label: 'S-03 structured idempotent replay' });
{
  const bp = await call(cs, 'POST', '/api/orders', { body: { ...structured, external_ref: `S8-bp-${tag}`, destination: { ...structured.destination, pincode: '012345' } }, expect: [201], label: 'invalid pincode is accepted, then flagged' });
  const flagged = bp.body?.data?.status === 'needs_review' && (bp.body?.data?.missing_fields ?? []).includes('destination.pincode');
  if (!flagged) { fails++; console.log(`FAIL invalid pincode not routed to needs_review: ${bp.body?.data?.status}`); }
}
await call(cs, 'POST', '/api/orders', { body: { ...structured, external_ref: `S8-bad-${tag}`, line_items: [{ sku, qty: 0 }], extra: 1 }, raw: true, expect: [400], label: 'unknown key → 400' });
await call(null, 'POST', '/api/orders', { body: { ...structured, external_ref: `S8-int-${tag}` }, headers: { Authorization: `Bearer ${process.env.INTAKE_API_TOKEN}` }, expect: [201], label: 'machine intake bearer' });
await call(null, 'POST', '/api/orders/email', { body: { client_id: clientId, raw_text: 'x' }, headers: { Authorization: `Bearer ${process.env.INTAKE_API_TOKEN}` }, expect: [401], label: 'bearer refused off createOrder' });

// ================================================================ S-04 / S-05 actions
const scoredId = so.body?.data?.order_id;
let ord = (await call(cs, 'GET', `/api/orders/${scoredId}`, { label: 'S-04 after create' })).body?.data;
if (ord?.shipments?.length) {
  const shp = ord.shipments[0];
  const alt = (shp.candidates ?? []).find((c) => c.eligible && c.carrier_id !== shp.carrier_id)?.carrier_id;
  await call(cs, 'POST', `/api/orders/${scoredId}/shipments/${shp.shipment_id}/carrier`, { body: { carrier_id: alt ?? 'A', expected_version: ord.version + 50 }, expect: [409], label: 'S-04 stale version' });
  if (alt) await call(cs, 'POST', `/api/orders/${scoredId}/shipments/${shp.shipment_id}/carrier`, { body: { carrier_id: alt, expected_version: ord.version, override_reason: 'integration check' }, label: 'S-04 change carrier' });
  ord = (await call(cs, 'GET', `/api/orders/${scoredId}`)).body?.data;
}
await call(cs, 'POST', `/api/orders/${scoredId}/rerun`, { label: 'S-04 rerun' });
await call(cs, 'POST', `/api/orders/${scoredId}/rerun`, { body: { stray: 1 }, raw: true, expect: [400], label: 'stray body (contract-issues #7)' });
const draft = await call(cs, 'POST', `/api/orders/${scoredId}/notifications`, { expect: [201, 409], label: 'S-04 draft notice' });
if (nrId) {
  const nr = (await call(cs, 'GET', `/api/orders/${nrId}`, { label: 'S-04 needs_review' })).body?.data;
  await call(cs, 'PATCH', `/api/orders/${nrId}/fields`, { body: { expected_version: (nr?.version ?? 0) + 9, destination: { pincode: '560034' } }, expect: [409], label: 'S-05 fill stale' });
  const sent = await call(cs, 'POST', `/api/orders/${nrId}/fix-request/send`, { label: 'S-05 send now' });
  const link = sent.body?.data?.update_link ?? '';
  if (!link.startsWith(process.env.CHECK_PUBLIC_WEB_URL ?? BASE)) { fails++; console.log(`FAIL update_link origin: ${link.replace(/\/update\/.*/, '/update/<token>')} (expected ${BASE})`); }
  const token = link.split('/update/')[1];
  if (token) {
    const d = await call(null, 'GET', `/api/public/update/${token}`, { label: 'S-12 describe' });
    const fields = d.body?.data?.fields?.map((f) => f.path ?? f) ?? [];
    await call(null, 'POST', `/api/public/update/${token}`, { body: { values: { 'destination.street': 'nope' } }, expect: [400], label: 'S-12 unlisted field' });
    const values = {};
    for (const f of fields) if (f === 'destination.pincode') values[f] = '560034';
    if (Object.keys(values).length) {
      await call(null, 'POST', `/api/public/update/${token}`, { body: { values }, label: 'S-12 submit' });
      await call(null, 'POST', `/api/public/update/${token}`, { body: { values }, expect: [410], label: 'S-12 reuse' });
    }
  }
  // second free-text order for inbox match + discard
  const em2 = await call(cs, 'POST', '/api/orders/email', { body: { client_id: clientId, raw_text: `Ref ${tag}-b. 4 Steel storage rack. Deliver to: 7 MG Road, Bengaluru` }, expect: [201], label: 'S-03 free text #2' });
  const nr2 = em2.body?.data?.order?.order_id;
  if (nr2) {
    await call(cs, 'POST', '/api/inbox/simulate', { body: { from: 'client@example.com', subject: `Re: ${nr2} address`, body: 'Pincode 560001' }, label: 'S-11 matched reply' });
    await call(cs, 'POST', '/api/inbox/simulate', { body: { subject: 'Re: ORD-20990101-0001 address', body: 'Pincode 560001' }, expect: [404], label: 'S-11 unknown order' });
    await call(cs, 'POST', '/api/inbox/simulate', { body: { subject: 'Hello', body: 'no ref' }, expect: [404, 400], label: 'S-11 no ref' });
  }
  const em3 = await call(cs, 'POST', '/api/orders/email', { body: { client_id: clientId, raw_text: `Ref ${tag}-c. 3 Steel storage rack. Deliver to: 9 Park Street, Kolkata` }, expect: [201], label: 'S-03 free text #3' });
  const nr3 = em3.body?.data?.order?.order_id;
  if (nr3) {
    await call(cs, 'POST', `/api/orders/${nr3}/discard`, { body: { reason: 'ab' }, raw: true, expect: [400], label: 'S-05 discard short reason' });
    await call(cs, 'POST', `/api/orders/${nr3}/discard`, { body: { reason: 'integration duplicate' }, label: 'S-05 discard' });
    await call(cs, 'POST', `/api/orders/${nr3}/discard`, { body: { reason: 'integration duplicate' }, expect: [409], label: 'S-05 discard twice' });
  }
}
{
  const r = review.body?.data?.find((o) => o.order_id !== nrId);
  if (r) {
    const full = (await call(cs, 'GET', `/api/orders/${r.order_id}`)).body?.data;
    const patch = { expected_version: full.version };
    if ((full.missing_fields ?? []).includes('destination.pincode')) patch.destination = { pincode: '560038' };
    if ((full.missing_fields ?? []).some((f) => f.startsWith('destination.contact'))) patch.destination = { ...(patch.destination ?? {}), contact_phone: '9845012345' };
    if (Object.keys(patch).length > 1) await call(cs, 'PATCH', `/api/orders/${r.order_id}/fields`, { body: patch, label: 'S-05 inline fill' });
  }
}

// ================================================================ S-06 approvals
const drafts = (await call(cs, 'GET', '/api/notifications?status=draft')).body?.data ?? [];
const d1 = draft.body?.data?.notification_id ?? drafts[0]?.notification_id;
if (d1) {
  await call(viewer, 'POST', `/api/notifications/${d1}/approve`, { expect: [403], label: 'S-06 viewer approve' });
  await call(cs, 'PATCH', `/api/notifications/${d1}`, { body: { status: 'approved' }, raw: true, expect: [400], label: 'S-06 PATCH status (AT-10a)' });
  await call(cs, 'PATCH', `/api/notifications/${d1}`, { body: { subject: 'Your order update from Last Mile Labs' }, label: 'S-06 edit' });
  await call(cs, 'GET', `/api/audit?entity_type=notification&entity_id=${d1}`, { label: 'S-06 evidence' });
  await call(cs, 'POST', `/api/notifications/${d1}/approve`, { label: 'S-06 approve' });
  await call(cs, 'POST', `/api/notifications/${d1}/approve`, { expect: [409], label: 'S-06 approve twice' });
}
const d2 = drafts.find((n) => n.notification_id !== d1)?.notification_id;
if (d2) {
  await call(cs, 'POST', `/api/notifications/${d2}/reject`, { body: { reason: 'x' }, raw: true, expect: [400], label: 'S-06 reject short reason' });
  await call(cs, 'POST', `/api/notifications/${d2}/reject`, { body: { reason: 'facts changed, redraft' }, label: 'S-06 reject' });
}

// ================================================================ admin rules + tick
const rules = (await call(admin, 'GET', '/api/rules')).body?.data ?? [];
const active = rules.find((r) => r.active) ?? rules[0];
if (active) {
  const input = {};
  for (const k of (spec.components.schemas.RulesConfigFields ?? spec.components.schemas.RulesConfigInput).required) input[k] = active[k];
  const nextV = `v${Math.max(...rules.map((r) => Number(r.version.slice(1)))) + 1}`;
  input.version = nextV; input.notes = 'Stage 8 integration copy of the active rules';
  await call(admin, 'POST', '/api/rules', { body: input, expect: [201], label: 'admin create' });
  await call(admin, 'POST', '/api/rules', { body: input, expect: [409], label: 'duplicate version' });
  await call(admin, 'POST', '/api/rules', { body: { ...input, version: 'v9998', fix_request_daily_deadline: '25:30' }, raw: true, expect: [400], label: '25:30 rejected (contract-issues #8)' });
  await call(cs, 'POST', `/api/rules/${nextV}/activate`, { expect: [403], label: 'cs activate' });
  await call(admin, 'POST', `/api/rules/${nextV}/activate`, { expect: [202], label: 'admin activate' });
  await call(admin, 'POST', '/api/rules/v9999/activate', { expect: [404], label: 'unknown version' });
}
await call(null, 'POST', '/api/internal/tick', { body: {}, headers: { 'X-Tick-Secret': process.env.TICK_SECRET }, label: 'tick' });
await call(null, 'POST', '/api/internal/tick', { body: {}, headers: { 'X-Tick-Secret': 'wrong-secret-value-123' }, expect: [401], label: 'tick bad secret' });

// ================================================================ logout + revocation
const stale = new Session('stale'); stale.jar = new Map(cs.jar);
await call(cs, 'POST', '/api/auth/logout', { expect: [204], label: 'logout' });
await call(cs, 'GET', '/api/auth/me', { expect: [401], label: 'after logout' });
await call(stale, 'GET', '/api/auth/me', { expect: [401], label: 'old cookie revoked (jti)' });

// ================================================================ summary
const all = ops.map((o) => o.id);
const missing = all.filter((id) => !covered.has(id));
console.log(`\n${rows.length} checks, ${fails} failed; operations covered with a passing call: ${covered.size}/${all.length}${missing.length ? ` (missing: ${missing.join(', ')})` : ''}`);
console.log(`headline ok: ${head.status === 200}`);
if (OUT) writeFileSync(OUT, JSON.stringify({ base: BASE, version: spec.info.version, fails, covered: [...covered], missing, rows }, null, 1));
process.exit(fails ? 1 : 0);
