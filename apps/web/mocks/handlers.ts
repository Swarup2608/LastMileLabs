// MSW request handlers for every OAS operation the web app calls (BLUEPRINT §5). They run in-process via
// msw's getResponse (mocks/fetch.ts), so no service worker is needed. Error envelopes and status codes follow
// the contract, including 401/403/404/409/410/429.
import { http, HttpResponse, delay } from 'msw';
import type { AuditEntry, Notification, Order, SessionUser, SimulateRequest } from '@/lib/api/types';
import type { Role } from '@/lib/constants';
import { CSRF_COOKIE, SESSION_COOKIE } from '@/lib/constants';
import { missingFieldLabel } from '@/lib/validation';
import {
  audit, buildOrder, CLIENTS, clientsAtRisk, draftNotification, HEATMAP, INTEGRITY, log, notifications, orders, REFERENCE, rescore,
  RULES, RULES_V2_DRAFT, stockQty, SUMMARY, summaryOf, SYSTEM, TODAY, withNotifications, addDays,
} from './db';

const META = { rules_version: 'v1' };
const ok = <T,>(data: T, meta: Record<string, unknown> = {}, status = 200) => HttpResponse.json({ data, meta: { ...META, request_id: rid(), ...meta } }, { status });
const fail = (status: number, code: string, message: string, headers?: Record<string, string>, details?: unknown) =>
  HttpResponse.json({ error: { code, message, details: details ?? { request_id: rid() } } }, { status, headers });
const rid = () => Math.random().toString(16).slice(2, 6) + '-' + Math.random().toString(16).slice(2, 6);
const now = () => new Date().toISOString();
const lat = (ms = 220) => delay(ms);

// ---------------------------------------------------------------- session (cookies are JS-readable in mock mode)
const USERS: Record<string, { id: string; name: string; role: Role }> = {
  'viewer@lastmilelabs.example': { id: 'USR-01JC0000000000000000000001', name: 'Demo Viewer', role: 'viewer' },
  'cs@lastmilelabs.example': { id: 'USR-01JC0000000000000000000002', name: 'Demo CS Agent', role: 'cs_agent' },
  'admin@lastmilelabs.example': { id: 'USR-01JC0000000000000000000003', name: 'Demo Admin', role: 'admin' },
};
const cookie = (n: string) => document.cookie.split('; ').find((c) => c.startsWith(`${n}=`))?.slice(n.length + 1) ?? null;
function session(): (SessionUser & { csrf: string }) | null {
  const v = cookie(SESSION_COOKIE);
  if (!v?.startsWith('mock.')) return null;
  const [, email, exp] = decodeURIComponent(v).split('|');
  const u = USERS[email];
  if (!u || Date.now() > Number(exp)) return null;
  return { id: u.id, email, name: u.name, role: u.role, expires_at: new Date(Number(exp)).toISOString(), csrf: cookie(CSRF_COOKIE) ?? '' };
}
const actorOf = (s: SessionUser): AuditEntry['actor'] => ({ type: 'staff', role: s.role, user_id: s.id, email: s.email, name: s.name });
const RANK: Record<Role, number> = { viewer: 0, cs_agent: 1, admin: 2 };

/** Guards: 401 without a session, 403 CSRF_INVALID on a mutation without the header, 403 FORBIDDEN below `min`. */
function guard(request: Request, min: Role = 'viewer') {
  const s = session();
  if (!s) return { res: fail(401, 'UNAUTHORIZED', 'Sign in to continue.') };
  if (request.method !== 'GET' && request.headers.get('X-CSRF-Token') !== s.csrf) return { res: fail(403, 'CSRF_INVALID', 'Security token missing or stale. Reload the page.') };
  if (RANK[s.role] < RANK[min]) return { res: fail(403, 'FORBIDDEN', `Your role is ${s.role}. This needs ${min} or admin.`) };
  return { s };
}
const failures = new Map<string, number[]>();
const intake: number[] = [];

// ---------------------------------------------------------------- mock LLM mode (toggle: localStorage lml-mock-llm)
const llmMode = () => (typeof localStorage !== 'undefined' && localStorage.getItem('lml-mock-llm')) || 'disabled';

// ---------------------------------------------------------------- free-text intake (rule-based stand-in)
function parseEmail(text: string) {
  const t = text.replace(/\s+/g, ' ');
  const cities = REFERENCE.cities.map((c) => c.city);
  const city = cities.find((c) => new RegExp(`\\b${c}\\b`, 'i').test(t)) ?? (/gurgaon/i.test(t) ? 'Gurugram' : /bangalore/i.test(t) ? 'Bengaluru' : null);
  const pincode = /\b[1-9][0-9]{5}\b/.exec(t)?.[0] ?? null;
  const phone = /(?:\+91[\s-]?)?([6-9][0-9]{4})\s?([0-9]{5})\b/.exec(t);
  const commitment = /same[\s-]?day/i.test(t) ? 'same_day' : /next[\s-]?day|tomorrow/i.test(t) ? 'next_day' : /standard/i.test(t) ? 'standard' : null;
  const street = /deliver(?:y)? to:?\s*([^\n]+)/i.exec(text)?.[1].split(',').filter((p) => !cities.some((c) => p.trim().toLowerCase() === c.toLowerCase()) && !/^[1-9][0-9]{5}$/.test(p.trim())).slice(-2).join(',').trim() || null;
  const carrierHit = REFERENCE.carriers.find((c) => new RegExp(`\\b${c.carrier_name.split(' ')[0]}\\b`, 'i').test(t));
  const lines = REFERENCE.skus
    .map((s, i) => ({ i, m: new RegExp(`${s.name.split(/[ ,]/)[0]}[^\\n]*?(?:x|×|qty)\\s*(\\d{1,4})`, 'i').exec(text) }))
    .filter((x) => x.m)
    .map((x) => [x.i, Number(x.m![1])] as [number, number]);
  return { city, pincode, contact: phone ? phone[1] + phone[2] : null, commitment, street, carrier: carrierHit?.carrier_id ?? null, lines };
}

let nextN = 274;
const nextOrderN = () => {
  while (orders.has(`ORD-${TODAY.replaceAll('-', '')}-${String(nextN).padStart(4, '0')}`)) nextN++;
  return nextN++;
};
const hashes = new Map<string, string>();

function istHHMM(d = new Date()) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
}

function bump(o: Order, ts = now()) {
  o.version += 1;
  o.updated_at = ts;
}

/** HIGH + scored with no open draft → one auto-draft (R-NOTIFY); open drafts go stale on a level change. */
function notifyRule(o: Order, before: string | undefined, ts: string) {
  const open = [...notifications.values()].find((n) => n.order_id === o.order_id && n.status === 'draft');
  if (open && before && before !== o.risk?.level) open.stale = true;
  if (!open && o.status === 'scored' && o.risk?.level === 'HIGH') draftNotification(o, ts, SYSTEM);
}

export const handlers = [
  // ------------------------------------------------------------ auth
  http.post('*/api/auth/login', async ({ request }) => {
    await lat(600);
    const body = (await request.json().catch(() => null)) as { email?: unknown; password?: unknown } | null;
    if (!body || typeof body.email !== 'string' || typeof body.password !== 'string' || Object.keys(body).length !== 2)
      return fail(400, 'VALIDATION_ERROR', 'Email and password are required.', undefined, [{ path: ['email'], message: 'Required' }]);
    const email = body.email.trim().toLowerCase();
    const f = (failures.get(email) ?? []).filter((t) => Date.now() - t < 15 * 60_000);
    if (f.length >= 5) return fail(429, 'RATE_LIMITED', 'Too many attempts. Try again later.', { 'Retry-After': String(Math.ceil((f[0] + 15 * 60_000 - Date.now()) / 1000)) });
    const u = USERS[email];
    // Mock: any password of 12+ characters works for the seeded emails (schema.md: seed passwords are ≥ 12 chars).
    if (!u || body.password.length < 12) {
      failures.set(email, [...f, Date.now()]);
      return fail(401, 'UNAUTHORIZED', 'Email or password is incorrect');
    }
    failures.delete(email);
    const exp = Date.now() + 8 * 3600_000;
    const csrf = rid() + rid();
    document.cookie = `${SESSION_COOKIE}=${encodeURIComponent(`mock.|${email}|${exp}`)}; Path=/; Max-Age=28800; SameSite=Lax`;
    document.cookie = `${CSRF_COOKIE}=${csrf}; Path=/; Max-Age=28800; SameSite=Lax`;
    log('user', u.id, 'auth.login', { type: 'staff', role: u.role, user_id: u.id, email, name: u.name }, now());
    return ok({ id: u.id, email, name: u.name, role: u.role, expires_at: new Date(exp).toISOString(), csrf_token: csrf });
  }),
  http.post('*/api/auth/logout', async ({ request }) => {
    const g = guard(request);
    if (g.res) return g.res;
    document.cookie = `${SESSION_COOKIE}=; Path=/; Max-Age=0`;
    document.cookie = `${CSRF_COOKIE}=; Path=/; Max-Age=0`;
    return new HttpResponse(null, { status: 204 });
  }),
  http.get('*/api/auth/me', async () => {
    await lat(80);
    const s = session();
    if (!s) return fail(401, 'UNAUTHORIZED', 'Not signed in.');
    const { csrf: _csrf, ...user } = s;
    void _csrf;
    return ok(user);
  }),

  // ------------------------------------------------------------ system / public
  http.get('*/api/health', () => {
    const llm = llmMode() as 'enabled' | 'disabled' | 'degraded';
    return ok({ status: llm === 'enabled' ? 'ok' : 'degraded', db: 'ok', llm, redis: 'disabled', rules_version: 'v1', demo_date: TODAY, server_time: now() }); // shape of the real getHealth (Stage 8 drift)
  }),
  http.get('*/api/public/headline', async () => {
    await lat(350);
    const c = (k: string) => SUMMARY.causes.find((x) => x.cause === k)!.share_of_late;
    const atRisk = clientsAtRisk();
    // bad_lanes: measured clean late rate per active bad lane, fixed by the region's lowest-rate non-bad carrier.
    const bad_lanes = RULES.bad_lanes.map(({ carrier_id, region }) => {
      const cell = (id: string) => HEATMAP.cells.find((x) => x.carrier_id === id && x.region === region)!;
      const fix = HEATMAP.cells.filter((x) => x.region === region && !x.bad_lane).sort((a, b) => a.clean_late_rate - b.clean_late_rate || a.carrier_id.localeCompare(b.carrier_id))[0];
      return { carrier_id, region, clean_late_rate: cell(carrier_id).clean_late_rate, fix_carrier_id: fix?.carrier_id ?? null, fix_clean_late_rate: fix?.clean_late_rate ?? null };
    });
    return ok({ period: SUMMARY.period, deliveries: SUMMARY.deliveries, late: SUMMARY.late, late_rate: SUMMARY.late_rate, route_deviation_share: c('ROUTE_DEVIATION'),
      upstream_four_share: c('INCOMPLETE_ADDRESS') + c('CUTOFF_MISS') + c('BAD_LANE') + c('STOCK_OUT'), measured: true as const,
      total_cost_inr: SUMMARY.total_cost_inr, baseline_late_rate: SUMMARY.baseline_late_rate,
      at_risk_revenue_inr: atRisk.reduce((n, x) => n + x.annual_revenue_inr, 0), at_risk_clients: atRisk.length,
      projected_upstream_fix_late_rate: 0.074, bad_lanes });
  }),
  http.get('*/api/public/update/:token', async ({ params }) => {
    await lat();
    const t = String(params.token);
    const [, kind, id] = t.split('.');
    if (kind === 'expired') return fail(401, 'TOKEN_EXPIRED', 'This link has expired.');
    if (kind === 'used') return fail(410, 'TOKEN_USED', 'This link was already used.');
    const o = orders.get(id ?? '');
    if (kind !== 'valid' || !o) return fail(401, 'UNAUTHORIZED', 'This link is not valid.');
    if (o.fix_request?.status === 'completed') return fail(410, 'TOKEN_USED', 'This link was already used.');
    return ok({
      order_ref: o.order_id, client_name: o.client.client_name,
      fields: o.missing_fields.map((p) => ({ path: p, label: missingFieldLabel(p), input: p === 'destination.pincode' ? 'pincode' : p === 'destination.contact' ? 'phone_or_email' : p === 'destination.city' ? 'city_select' : p === 'commitment_type' ? 'commitment_select' : 'text', line_product_text: null })),
      expires_at: new Date(Date.parse(o.fix_request?.sent_at ?? now()) + RULES.update_token_ttl_hours * 3600_000).toISOString(),
    }, {}, 200);
  }),
  http.post('*/api/public/update/:token', async ({ params, request }) => {
    await lat(500);
    const [, kind, id] = String(params.token).split('.');
    if (kind === 'expired') return fail(401, 'TOKEN_EXPIRED', 'This link has expired.');
    const o = orders.get(id ?? '');
    if (kind !== 'valid' || !o) return fail(401, 'UNAUTHORIZED', 'This link is not valid.');
    if (o.fix_request?.status === 'completed') return fail(410, 'TOKEN_USED', 'This link was already used.');
    const { values } = (await request.json()) as { values: Record<string, string> };
    const keys = Object.keys(values);
    if (keys.some((k) => !o.missing_fields.includes(k))) return fail(400, 'VALIDATION_ERROR', 'A field that was not requested was submitted.');
    applyValues(o, values, 'client');
    const before = o.risk?.level;
    rescore(o, 'client_update', now());
    bump(o);
    if (o.fix_request) o.fix_request.status = o.missing_fields.length ? o.fix_request.status : 'completed';
    log('order', o.order_id, `Client submitted ${keys.join(', ')} via update link`, { type: 'client', role: null, user_id: null, email: null, name: o.client.client_name }, now());
    notifyRule(o, before, now());
    return ok({ order_ref: o.order_id, accepted_fields: keys, still_missing: o.missing_fields });
  }),

  // ------------------------------------------------------------ reference
  http.get('*/api/reference', ({ request }) => guard(request).res ?? ok(REFERENCE, { synthetic: true })),
  http.get('*/api/clients', ({ request }) => {
    const g = guard(request);
    if (g.res) return g.res;
    const q = (new URL(request.url).searchParams.get('q') ?? '').toLowerCase();
    return ok(CLIENTS.filter((c) => `${c.client_id} ${c.client_name}`.toLowerCase().includes(q)).slice(0, 20));
  }),

  // ------------------------------------------------------------ orders
  http.get('*/api/orders', async ({ request }) => {
    await lat(260);
    const g = guard(request);
    if (g.res) return g.res;
    const sp = new URL(request.url).searchParams;
    const st = sp.get('status')?.split(',');
    const lv = sp.get('risk_level')?.split(',');
    const scope = sp.get('scope');
    // q (OAS 1.1.0): literal prefix match on order id, client name or destination city, case-insensitive.
    const q = sp.get('q')?.trim().toLowerCase();
    const prefix = (o: Order) => !q || [o.order_id, o.client.client_name, o.destination.city ?? ''].some((v) => v.toLowerCase().startsWith(q));
    const tomorrow = addDays(TODAY, 1);
    let rows = [...orders.values()].filter((o) =>
      (st ? st.includes(o.status) : o.status !== 'discarded') && (!lv || (o.risk && lv.includes(o.risk.level))) &&
      (scope !== 'today' || o.pick_list_date === TODAY || o.pick_list_date === tomorrow) &&
      (!sp.get('channel') || o.channel === sp.get('channel')) && (!sp.get('client_id') || o.client.client_id === sp.get('client_id')) &&
      (sp.get('demo_batch') === null || String(o.demo_batch) === sp.get('demo_batch')) && prefix(o));
    const sort = sp.get('sort') ?? 'received_desc';
    rows = rows.sort((a, b) =>
      sort === 'rupees_at_risk_desc' ? (b.risk?.rupees_at_risk_inr ?? 0) - (a.risk?.rupees_at_risk_inr ?? 0)
        : sort === 'due_at_asc' ? Date.parse(a.fix_request?.due_at ?? '9999') - Date.parse(b.fix_request?.due_at ?? '9999')
          : Date.parse(b.received_at) - Date.parse(a.received_at));
    const page = Number(sp.get('page') ?? 1);
    const size = Number(sp.get('page_size') ?? 25);
    return ok(rows.slice((page - 1) * size, page * size).map(summaryOf), { page, page_size: size, total: rows.length, projected: true, synthetic: true });
  }),
  http.get('*/api/orders/:id', async ({ request, params }) => {
    await lat();
    const g = guard(request);
    if (g.res) return g.res;
    const o = orders.get(String(params.id));
    return o ? ok(withNotifications(o), { projected: true, synthetic: true }) : fail(404, 'NOT_FOUND', `${params.id} doesn’t exist or was discarded.`);
  }),
  http.get('*/api/orders/:id/risk', ({ request, params }) => {
    const g = guard(request);
    if (g.res) return g.res;
    const o = orders.get(String(params.id));
    if (!o) return fail(404, 'NOT_FOUND', 'Order not found.');
    return ok({ order_id: o.order_id, risk: o.risk!, assessments: o.shipments.length ? o.shipments.map((s) => s.assessment!) : [o.order_assessment!] }, { projected: true });
  }),
  http.post('*/api/orders/email', async ({ request }) => {
    const g = guard(request, 'cs_agent');
    if (g.res) return g.res;
    intake.push(Date.now());
    if (intake.filter((t) => Date.now() - t < 60_000).length > 30) return fail(429, 'RATE_LIMITED', 'Email intake allows 30 per minute per user.', { 'Retry-After': '41' });
    const body = (await request.json()) as { client_id: string; raw_text: string; channel?: 'email' | 'other' };
    // Same strict validation as the API (EmailOrderInput.raw_text minLength 1), Stage 8 drift fix.
    if (typeof body.raw_text !== 'string' || !body.raw_text.length || !/^C[0-9]{3}$/.test(body.client_id ?? '')) return fail(400, 'VALIDATION_ERROR', 'Invalid request body');
    await lat(1100);
    const key = body.client_id + '|' + body.raw_text.trim();
    if (hashes.has(key)) {
      const o = orders.get(hashes.get(key)!)!;
      return ok({ parsed_email: parsedEmailOf(o), order: withNotifications(o) }, { duplicate: true, llm_mode: 'disabled' }, 200);
    }
    const tooLong = body.raw_text.length > 12_000;
    const p = tooLong ? { city: null, pincode: null, contact: null, commitment: null, street: null, carrier: null, lines: [] as [number, number][] } : parseEmail(body.raw_text);
    const n = nextOrderN();
    const o = buildOrder({ n, client: body.client_id, channel: body.channel ?? 'email', received: istHHMM(), commitment: p.commitment as never, city: p.city ?? 'Delhi',
      street: p.street, pincode: p.pincode, contact: p.contact, lines: p.lines.length ? p.lines : [[0, 1]], carrier: p.carrier as never, demo: false, split: p.lines.length > 1 });
    if (!p.city) { o.destination.city = null; o.destination.region = null; rescore(o, 'ingest', now()); }
    if (!p.lines.length) { o.line_items = []; o.missing_fields = [...o.missing_fields, 'line_items']; o.status = 'needs_review'; }
    // buildOrder already wrote API-style keys (stored field paths); the free-text source is 'rules' (no LLM in mocks).
    for (const k of Object.keys(o.field_provenance)) o.field_provenance[k] = 'rules';
    orders.set(o.order_id, o);
    hashes.set(key, o.order_id);
    log('order', o.order_id, 'order.created (email, rule-based extractor)', actorOf(g.s), now());
    if (o.status === 'needs_review') log('order', o.order_id, `needs_review: ${o.missing_fields.join(', ')} missing; fix request drafted`, SYSTEM, now());
    notifyRule(o, undefined, now());
    return ok({ parsed_email: parsedEmailOf(o, tooLong), order: withNotifications(o) }, { llm_mode: 'disabled' }, 201);
  }),
  http.post('*/api/orders', async ({ request }) => {
    const g = guard(request, 'cs_agent');
    if (g.res) return g.res;
    const b = (await request.json()) as { client_id: string; channel: 'api' | 'edi' | 'other'; external_ref?: string; commitment_type?: string; destination?: Record<string, string | null>; line_items?: { sku?: string; qty?: number }[]; carrier_id?: string };
    await lat(700);
    const dup = b.external_ref && [...orders.values()].find((o) => o.client.client_id === b.client_id && o.external_ref === b.external_ref);
    if (dup) return ok(withNotifications(dup), { duplicate: true }, 200);
    const n = nextOrderN();
    const lines = (b.line_items ?? []).map((l) => [REFERENCE.skus.findIndex((s) => s.sku === l.sku), l.qty ?? 1] as [number, number]).filter(([i]) => i >= 0);
    const o = buildOrder({ n, client: b.client_id, channel: b.channel, received: istHHMM(), commitment: (b.commitment_type ?? null) as never, city: b.destination?.city ?? 'Delhi',
      street: b.destination?.street ?? null, pincode: b.destination?.pincode ?? null, contact: b.destination?.contact_phone ?? b.destination?.contact_email ?? null,
      lines: lines.length ? lines : [[0, 1]], carrier: (b.carrier_id ?? null) as never, demo: false, split: lines.length > 1 });
    if (b.external_ref) o.external_ref = b.external_ref;
    orders.set(o.order_id, o);
    log('order', o.order_id, `order.created (${b.channel})`, actorOf(g.s), now());
    notifyRule(o, undefined, now());
    return ok(withNotifications(o), {}, 201);
  }),
  http.patch('*/api/orders/:id/fields', async ({ request, params }) => {
    const g = guard(request, 'cs_agent');
    if (g.res) return g.res;
    await lat(500);
    const o = orders.get(String(params.id));
    if (!o) return fail(404, 'NOT_FOUND', 'Order not found.');
    const b = (await request.json()) as { expected_version: number; commitment_type?: string; destination?: Record<string, string | null> };
    if (b.expected_version !== o.version) return fail(409, 'CONFLICT', `This order changed while you were looking (now version ${o.version}). Reload it.`);
    const values: Record<string, string> = {};
    if (b.commitment_type) values.commitment_type = b.commitment_type;
    for (const [k, v] of Object.entries(b.destination ?? {})) if (v) values[`destination.${k === 'contact_phone' || k === 'contact_email' ? 'contact' : k}`] = v;
    applyValues(o, values, 'staff');
    const before = o.risk?.level;
    rescore(o, 'fields_updated', now());
    bump(o);
    if (!o.missing_fields.length && o.fix_request && o.fix_request.status !== 'completed') o.fix_request.status = 'cancelled';
    log('order', o.order_id, `Fields filled by staff: ${Object.keys(values).join(', ')}${o.missing_fields.length ? '' : '. Fix request cancelled (staff_completed)'}`, actorOf(g.s), now());
    notifyRule(o, before, now());
    return ok(withNotifications(o));
  }),
  http.post('*/api/orders/:id/discard', async ({ request, params }) => {
    const g = guard(request, 'cs_agent');
    if (g.res) return g.res;
    const o = orders.get(String(params.id));
    if (!o) return fail(404, 'NOT_FOUND', 'Order not found.');
    if (o.status === 'discarded') return fail(409, 'CONFLICT', 'Already discarded.');
    const { reason } = (await request.json()) as { reason: string };
    o.status = 'discarded';
    if (o.fix_request && o.fix_request.status !== 'completed') o.fix_request.status = 'cancelled';
    for (const n of notifications.values()) if (n.order_id === o.order_id && n.status === 'draft') n.status = 'rejected';
    bump(o);
    log('order', o.order_id, 'order.discarded', actorOf(g.s), now(), reason);
    return ok(withNotifications(o));
  }),
  http.post('*/api/orders/:id/rerun', async ({ request, params }) => {
    const g = guard(request, 'cs_agent');
    if (g.res) return g.res;
    await lat(700);
    const o = orders.get(String(params.id));
    if (!o) return fail(404, 'NOT_FOUND', 'Order not found.');
    rescore(o, 'rerun', now());
    bump(o);
    log('order', o.order_id, 'pipeline.rerun (LLM still unavailable: fallbacks kept)', actorOf(g.s), now());
    return ok(withNotifications(o));
  }),
  http.post('*/api/orders/:id/shipments/:sid/carrier', async ({ request, params }) => {
    const g = guard(request, 'cs_agent');
    if (g.res) return g.res;
    await lat(450);
    const o = orders.get(String(params.id));
    if (!o) return fail(404, 'NOT_FOUND', 'Order not found.');
    if (!o.shipments.length) return fail(409, 'NEEDS_REVIEW', 'This order has no allocation yet.');
    const b = (await request.json()) as { carrier_id: string; expected_version: number; override_reason?: string };
    if (b.expected_version !== o.version) return fail(409, 'CONFLICT', `This order changed while you were looking (now version ${o.version}). Reload it.`);
    const sh = o.shipments.find((s) => s.shipment_id === params.sid);
    if (!sh) return fail(404, 'NOT_FOUND', 'Shipment not found.');
    const cand = sh.suggestion?.candidates.find((c) => c.carrier_id === b.carrier_id);
    if (cand?.bad_lane && !b.override_reason) return fail(400, 'VALIDATION_ERROR', 'A bad-lane carrier needs an override reason.', undefined, [{ path: ['override_reason'], message: 'Required for a BAD_LANE carrier' }]);
    const from = sh.carrier_id;
    sh.carrier_id = b.carrier_id as never;
    sh.carrier_source = 'staff';
    const before = o.risk?.level;
    rescore(o, 'carrier_changed', now());
    bump(o);
    log('order', o.order_id, `Carrier changed ${from} → ${b.carrier_id} on ${sh.shipment_id.slice(-2)}. Re-scored: ${o.risk?.level}`, actorOf(g.s), now(), b.override_reason ?? null);
    notifyRule(o, before, now());
    return ok(withNotifications(o));
  }),
  http.post('*/api/orders/:id/fix-request/send', async ({ request, params }) => {
    const g = guard(request, 'cs_agent');
    if (g.res) return g.res;
    await lat(400);
    const o = orders.get(String(params.id));
    if (!o?.fix_request) return fail(404, 'NOT_FOUND', 'No fix request for this order.');
    if (o.fix_request.status !== 'draft') return fail(409, 'CONFLICT', 'The fix request was already sent or closed.');
    Object.assign(o.fix_request, { status: 'sent_simulated', sent_at: now(), sent_by: actorOf(g.s), sent_reason: 'manual', update_link: `${location.origin}/update/mock.valid.${o.order_id}` });
    log('order', o.order_id, 'fix_request.sent (manual)', actorOf(g.s), now());
    return ok(o.fix_request);
  }),
  http.post('*/api/orders/:id/notifications', async ({ request, params }) => {
    const g = guard(request, 'cs_agent');
    if (g.res) return g.res;
    const o = orders.get(String(params.id));
    if (!o) return fail(404, 'NOT_FOUND', 'Order not found.');
    if ([...notifications.values()].some((n) => n.order_id === o.order_id && n.status === 'draft')) return fail(409, 'CONFLICT', 'This order already has an open draft.');
    return ok(draftNotification(o, now(), actorOf(g.s), true), {}, 201);
  }),
  http.get('*/api/inventory/check', ({ request }) => {
    const g = guard(request);
    if (g.res) return g.res;
    const sp = new URL(request.url).searchParams;
    const whs = sp.get('warehouses')!.split(',');
    const lines = sp.get('lines')!.split(',').map((l) => l.split(':')).map(([sku, q]) => ({ sku, requested: Number(q) }));
    const availability = whs.map((w, i) => {
      const ls = lines.map((l) => ({ ...l, available: stockQty(w, l.sku), sufficient: stockQty(w, l.sku) >= l.requested }));
      return { warehouse_id: w, rank: i + 1, covers_all: ls.every((l) => l.sufficient), lines: ls };
    });
    return ok({ availability, plan: { status: 'allocated' as const, nearest_fulfils_all: availability[0]?.covers_all ?? false, shipments: [], unfulfilled_skus: [] }, synthetic: true as const }, { synthetic: true });
  }),

  // ------------------------------------------------------------ notifications
  http.get('*/api/notifications', async ({ request }) => {
    await lat();
    const g = guard(request);
    if (g.res) return g.res;
    const st = new URL(request.url).searchParams.get('status');
    const rows = [...notifications.values()].filter((n) => !st || n.status === st).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return ok(rows, { total: rows.length, page: 1, page_size: 100 });
  }),
  http.patch('*/api/notifications/:id', async ({ request, params }) => {
    const g = guard(request, 'cs_agent');
    if (g.res) return g.res;
    const n = notifications.get(String(params.id));
    if (!n) return fail(404, 'NOT_FOUND', 'Draft not found.');
    if (n.status !== 'draft') return fail(409, 'CONFLICT', 'Only drafts can be edited.');
    Object.assign(n.draft, await request.json());
    return ok(n);
  }),
  http.post('*/api/notifications/:id/approve', async ({ request, params }) => {
    const g = guard(request, 'cs_agent');
    if (g.res) return g.res;
    await lat(800);
    const n = notifications.get(String(params.id));
    if (!n) return fail(404, 'NOT_FOUND', 'Draft not found.');
    if (n.status !== 'draft') return fail(409, 'CONFLICT', 'This notice is no longer a draft.');
    if (orders.get(n.order_id)?.status === 'needs_review') return fail(409, 'NEEDS_REVIEW', 'The order needs review, so the notice can’t be approved yet.');
    if (n.stale) return fail(409, 'CONFLICT', 'This draft is stale: the order was re-scored after it was written. Redraft it from the current facts before approving.');
    const t = now();
    Object.assign(n, { status: 'sent', approved_by: actorOf(g.s), approved_at: t, sent_at: t } satisfies Partial<Notification>);
    log('notification', n.notification_id, 'notification.approved', actorOf(g.s), t);
    log('notification', n.notification_id, 'notification.sent (simulated)', SYSTEM, t);
    log('order', n.order_id, 'Delay notice approved and sent (simulated)', actorOf(g.s), t);
    return ok(n);
  }),
  http.post('*/api/notifications/:id/reject', async ({ request, params }) => {
    const g = guard(request, 'cs_agent');
    if (g.res) return g.res;
    const n = notifications.get(String(params.id));
    if (!n) return fail(404, 'NOT_FOUND', 'Draft not found.');
    if (n.status !== 'draft') return fail(409, 'CONFLICT', 'This notice is no longer a draft.');
    const { reason } = (await request.json()) as { reason: string };
    Object.assign(n, { status: 'rejected', rejected_by: actorOf(g.s), reject_reason: reason });
    log('notification', n.notification_id, 'notification.rejected', actorOf(g.s), now(), reason);
    return ok(n);
  }),
  http.post('*/api/inbox/simulate', async ({ request }) => {
    const g = guard(request, 'cs_agent');
    if (g.res) return g.res;
    await lat(600);
    const b = (await request.json()) as { subject: string; body: string; from?: string };
    const ref = /ORD-[0-9]{8}-[0-9]{4}/.exec(b.subject)?.[0];
    if (!ref || !orders.has(ref)) return fail(404, 'NOT_FOUND', 'No order reference found in the subject.');
    const o = orders.get(ref)!;
    if (o.status !== 'needs_review') return fail(409, 'CONFLICT', `${ref} isn’t waiting for client details.`);
    const p = parseEmail(b.body);
    const values: Record<string, string> = {};
    if (o.missing_fields.includes('destination.pincode') && p.pincode) values['destination.pincode'] = p.pincode;
    if (o.missing_fields.includes('destination.contact') && p.contact) values['destination.contact'] = p.contact;
    if (o.missing_fields.includes('destination.city') && p.city) values['destination.city'] = p.city;
    applyValues(o, values, 'client');
    const before = o.risk?.level;
    rescore(o, 'client_update', now());
    bump(o);
    if (!o.missing_fields.length && o.fix_request) o.fix_request.status = 'completed';
    log('order', o.order_id, `Inbound reply filled ${Object.keys(values).join(', ') || 'nothing'}`, { type: 'client', role: null, user_id: null, email: b.from ?? null, name: o.client.client_name }, now());
    notifyRule(o, before, now());
    return ok({ order_id: o.order_id, filled_fields: Object.keys(values), still_missing: o.missing_fields, order: withNotifications(o) });
  }),

  // ------------------------------------------------------------ insights
  http.get('*/api/insights/summary', async ({ request }) => { await lat(); return guard(request).res ?? ok(SUMMARY); }),
  http.get('*/api/insights/carrier-region', async ({ request }) => { await lat(); return guard(request).res ?? ok(HEATMAP); }),
  http.get('*/api/insights/clients-at-risk', async ({ request }) => { await lat(); return guard(request).res ?? ok(clientsAtRisk()); }),
  http.get('*/api/insights/integrity', async ({ request }) => { await lat(); return guard(request).res ?? ok(INTEGRITY); }),
  http.get('*/api/insights/today', async ({ request }) => {
    await lat();
    const g = guard(request);
    if (g.res) return g.res;
    const tomorrow = addDays(TODAY, 1);
    const live = [...orders.values()].filter((o) => o.status !== 'discarded' && (o.pick_list_date === TODAY || o.pick_list_date === tomorrow));
    const by = { LOW: 0, MEDIUM: 0, HIGH: 0 };
    live.forEach((o) => o.risk && by[o.risk.level]++);
    const byCause = (['CUTOFF_MISS', 'INCOMPLETE_ADDRESS', 'STOCK_OUT', 'BAD_LANE'] as const).map((cause) => ({ cause, orders: live.filter((o) => o.risk?.causes.includes(cause)).length }));
    return ok({
      today: TODAY, orders: live.length, by_risk: by, by_cause: byCause,
      rupees_at_risk_inr: live.filter((o) => o.risk?.level !== 'LOW').reduce((n, o) => n + (o.risk?.rupees_at_risk_inr ?? 0), 0),
      needs_review: live.filter((o) => o.status === 'needs_review').length,
      pending_approvals: [...notifications.values()].filter((n) => n.status === 'draft').length,
      fix_requests_due_before_cutoff: live.filter((o) => o.fix_request?.status === 'draft').length,
      demo_batch: { present: true, count: [...orders.values()].filter((o) => o.demo_batch).length },
    }, { projected: true, synthetic: true });
  }),
  http.post('*/api/simulate', async ({ request }) => {
    const g = guard(request);
    if (g.res) return g.res;
    await lat(180);
    const b = (await request.json()) as SimulateRequest;
    // Mock projection anchored to AT-11 (0.290 → 0.074 with the four upstream fixes → 0.034 with route too).
    const r = Math.max(SUMMARY.baseline_late_rate, SUMMARY.late_rate - (b.enforce_cutoff ? 0.0531 : 0) - 0.0665 * ((b.fix_addresses_pct ?? 0) / 100) - 0.0454 * ((b.stock_fix_pct ?? 0) / 100) - (b.block_bad_lanes ? 0.0511 : 0) - (b.fix_route_deviation ? 0.04 : 0));
    const projected_late = Math.round(r * SUMMARY.deliveries);
    const avoided = SUMMARY.late - projected_late;
    return ok({ baseline_late_rate: SUMMARY.late_rate, projected_late_rate: Math.round(r * 1000) / 1000, baseline_late: SUMMARY.late, projected_late, late_avoided: Math.max(0, avoided),
      projected_cost_avoided_inr: Math.round(Math.max(0, avoided) * (RULES.redelivery_cost_inr + RULES.penalty_inr * 0.494)),
      routing_only_ceiling_share: SUMMARY.causes.find((c) => c.cause === 'ROUTE_DEVIATION')!.share_of_late, method: 'cause_combo_reweighting (mock approximation)', projected: true as const }, { projected: true });
  }),
  http.get('*/api/rules', ({ request }) => guard(request).res ?? ok([RULES, RULES_V2_DRAFT])),
  http.get('*/api/audit', async ({ request }) => {
    await lat(150);
    const g = guard(request);
    if (g.res) return g.res;
    const sp = new URL(request.url).searchParams;
    const type = sp.get('entity_type');
    const id = sp.get('entity_id');
    const rows = audit.filter((a) => a.entity.type === type && a.entity.id === id).sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
    return ok(rows, { total: rows.length, page: 1, page_size: 50 });
  }),
];

function applyValues(o: Order, values: Record<string, string>, source: 'staff' | 'client') {
  for (const [k, v] of Object.entries(values)) {
    // Provenance keys follow the API: the stored field path (destination.contact_phone / contact_email).
    let key = k;
    if (k === 'commitment_type') o.commitment_type = v as Order['commitment_type'];
    else if (k === 'destination.contact') {
      if (v.includes('@')) { o.destination.contact_email = v; key = 'destination.contact_email'; }
      else { o.destination.contact_phone = v.replace(/\D/g, '').slice(-10); key = 'destination.contact_phone'; }
    } else if (k.startsWith('destination.')) {
      const f = k.split('.')[1] as 'street' | 'city' | 'pincode';
      o.destination[f] = v;
      if (f === 'city') o.destination.region = REFERENCE.cities.find((c) => c.city === v)?.region ?? null;
    }
    o.field_provenance[key] = source;
  }
}

function parsedEmailOf(o: Order, tooLong = false) {
  return {
    parsed_email_id: o.parsed_email_id ?? `PEM-${o.order_id}`, status: (o.status === 'needs_review' ? 'needs_review' : 'parsed') as 'needs_review' | 'parsed',
    parsed: { commitment_type: o.commitment_type, destination: { street: o.destination.street, city: o.destination.city, pincode: o.destination.pincode, contact_phone: o.destination.contact_phone, contact_email: o.destination.contact_email },
      line_items: o.line_items.map((l) => ({ product_text: l.product_text, qty: l.qty })), requested_carrier_id: o.requested_carrier_id },
    field_confidence: {}, missing_fields: o.missing_fields, dropped_by_no_invention_check: [], injection_flags: tooLong ? ['INPUT_TOO_LONG'] : [], mode: 'disabled' as const,
  };
}
