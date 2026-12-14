// Shared fixtures for the Stage 9 journey suite (real backend, mocks off).
// - `calls`: auto fixture that validates every /api/* exchange the browser makes against openapi.yaml (reuses Stage 8 contract.mjs);
//   responses forced with page.route carry `x-forced: 1` and are exempt.
// - `seed(role)`: API client signed in as a role (cookies from global-setup), used to build the data a journey needs.
// - helpers: signIn (cached cookies), uiSignIn (types into S-14), tick (postTick with clock), forged session / update tokens.
import { test as base, expect, request as pwRequest } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, checkExchange, opOf } from '../integration/contract.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
if (existsSync(join(ROOT, '.env'))) process.loadEnvFile(join(ROOT, '.env'));
const require = createRequire(join(ROOT, 'package.json'));

export { expect };
export const BASE = (process.env.WEB_BASE ?? 'http://localhost:3100').replace(/\/$/, '');
export const EMAILS = { viewer: 'viewer@lastmilelabs.example', cs_agent: 'cs@lastmilelabs.example', admin: 'admin@lastmilelabs.example' };
export const PW = { viewer: process.env.SEED_PASSWORD_VIEWER, cs_agent: process.env.SEED_PASSWORD_CS_AGENT, admin: process.env.SEED_PASSWORD_ADMIN };
const cookiesFor = (role) => JSON.parse(readFileSync(join(here, '.auth', 'cookies.json'), 'utf8'))[role];

/** Test options: title is prefixed by the caller with the journey id; annotations drive the traceability matrix and video index. */
export const journey = ({ id, role, story, at = [], slug, main = false, phaseB = false }) => ({
  tag: [...(main ? ['@main'] : []), ...(phaseB ? ['@phase-b'] : [])],
  annotation: [
    { type: 'journey', description: id }, { type: 'role', description: role }, { type: 'story', description: story },
    { type: 'at', description: at.join(',') }, { type: 'video', description: slug },
  ],
});

export const test = base.extend({
  calls: [async ({ context }, use, testInfo) => {
    const calls = [];
    context.on('response', async (res) => {
      const rq = res.request();
      const url = new URL(rq.url());
      if (url.origin !== BASE || !url.pathname.startsWith('/api/')) return;
      const o = opOf(rq.method(), url.pathname);
      const rec = { op: o?.id ?? '?', method: rq.method(), path: url.pathname.replace(/(update\/)[^/]+/, '$1<token>') + url.search, status: res.status(), forced: res.headers()['x-forced'] === '1', problems: [] };
      calls.push(rec);
      let reqBody; let resBody;
      try { const pd = rq.postData(); if (pd) reqBody = JSON.parse(pd); } catch { /* not JSON */ }
      if (res.status() !== 204) { try { resBody = await res.json(); rec.body = resBody; } catch { /* aborted */ } }
      rec.problems = checkExchange(o, res.status(), reqBody, resBody);
    });
    await use(calls);
    await new Promise((r) => setTimeout(r, 300));
    const summary = calls.map(({ body, ...c }) => c);
    await testInfo.attach('api-calls.json', { body: JSON.stringify(summary, null, 1), contentType: 'application/json' });
    const bad = summary.filter((c) => c.problems.length && !c.forced);
    expect(bad, `off-contract API exchanges:\n${bad.map((b) => `${b.method} ${b.path} ${b.status}: ${b.problems.join('; ')}`).join('\n')}`).toEqual([]);
  }, { auto: true }],

  /** API client through the web origin for a role (cookies + CSRF), or anonymous with role = null. */
  seed: async ({}, use) => {
    const made = [];
    await use(async (role) => {
      const ctx = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE }, storageState: { cookies: role ? cookiesFor(role) : [], origins: [] } });
      made.push(ctx);
      const csrf = async () => decodeURIComponent((await ctx.storageState()).cookies.find((c) => c.name === 'lml_csrf')?.value ?? '');
      const send = async (m, p, data, headers = {}) => {
        const res = await ctx[m](p, { data, headers: { 'X-CSRF-Token': await csrf(), ...headers }, failOnStatusCode: false });
        return { status: res.status(), headers: res.headers(), body: await res.json().catch(() => null) };
      };
      return {
        get: (p) => send('get', p, undefined),
        post: (p, data, h) => send('post', p, data, h),
        patch: (p, data, h) => send('patch', p, data, h),
      };
    });
    for (const c of made) await c.dispose();
  },
});

/** The public update routes allow 20 requests per minute per IP (BLUEPRINT §9). Journeys that open update links first ask the server
 *  (RateLimit header, draft-7) how much headroom is left and wait for the window to reset when there is not enough. */
export async function publicBudget(need = 10) {
  const ctx = await pwRequest.newContext({ baseURL: BASE });
  try {
    for (let i = 0; i < 4; i++) {
      const r = await ctx.get('/api/public/update/budget-probe');
      const m = /remaining=(\d+)/.exec(r.headers().ratelimit ?? '');
      const reset = Number(/reset=(\d+)/.exec(r.headers().ratelimit ?? '')?.[1] ?? 60);
      if (r.status() !== 429 && m && Number(m[1]) >= need) return;
      await new Promise((res) => setTimeout(res, (reset + 1) * 1000));
    }
  } finally { await ctx.dispose(); }
}

export const waitOp = (page, op, pred = () => true) =>
  page.waitForResponse((r) => { const u = new URL(r.url()); return opOf(r.request().method(), u.pathname)?.id === op && pred(r, u); }, { timeout: 45_000 });

/** Signed-in start for a journey: cached API session cookies for the role, then the dashboard (the post-login landing). */
export async function signIn(page, role, to = '/dashboard') {
  await page.context().addCookies(cookiesFor(role));
  await page.goto(to);
  await page.waitForURL(new RegExp(to.split('?')[0].replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&')));
}

/** A real sign-in through the S-14 form (fresh session; counts against the 20/15 min IP limiter). */
export async function uiSignIn(page, role, from = '/login') {
  await page.goto(from);
  await page.locator('#email').fill(EMAILS[role]);
  await page.locator('#pw').fill(PW[role]);
  await Promise.all([waitOp(page, 'login'), page.getByRole('button', { name: 'Sign in' }).click()]);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

export const uniq = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
/** Free text that the rule-based extractor turns into: Delhi (North), carrier D, same-day, SKU-001 x6, NO pincode (needs_review). */
export const demoEmail = (tag = 'demo') =>
  `Subject: ${tag} ${uniq()}\nHello, order: 6 x Corrugated Box Small same day. Deliver to: 14 Connaught Place, Delhi, contact 9845012345. Use carrier D.`;
/** Free text with a missing pincode in a non-North city (no bad lane). */
export const plainEmail = (tag = 'plain', city = 'Bengaluru') =>
  `Subject: ${tag} ${uniq()}\nPlease send 4 x Bubble Wrap Roll next day. Deliver to: 22 Residency Road, ${city}, contact 9845012345.`;

/** Structured order body for createOrder. Delhi + carrier D = BAD_LANE; complete address; SKU-001. */
export const structured = (over = {}) => ({
  client_id: 'C190', channel: 'api', external_ref: `E2E-${uniq()}`, commitment_type: 'next_day', carrier_id: 'D',
  destination: { street: '14 Connaught Place', city: 'Delhi', pincode: '110001', contact_phone: '9845012345' },
  line_items: [{ product_text: 'Corrugated Box Small', sku: 'SKU-001', qty: 3 }],
  ...over,
});

/** Fills every enabled visible input/select in `scope` with a valid value for its kind. */
export async function fillAll(scope, pincode = '560034') {
  for (const el of await scope.locator('select:enabled').all()) if (await el.isVisible()) await el.selectOption({ index: 1 });
  for (const el of await scope.locator('input:enabled:not([type=hidden]):not([type=checkbox]):not([type=radio])').all()) {
    if (!(await el.isVisible())) continue;
    const key = `${await el.getAttribute('id')} ${await el.evaluate((e) => e.labels?.[0]?.textContent ?? '')}`.toLowerCase();
    await el.fill(/pincode/.test(key) ? pincode : /contact|phone|email/.test(key) ? '9845012345' : /qty|quantity/.test(key) ? '5' : /street/.test(key) ? '14 Residency Road' : 'Corrugated Box Small');
  }
}

/** postTick as the system (X-Tick-Secret from .env); `now` is honoured because the e2e API runs with ALLOW_CLOCK_OVERRIDE=true. */
export async function tick(now) {
  const ctx = await pwRequest.newContext({ baseURL: BASE });
  const r = await ctx.post('/api/internal/tick', { data: now ? { now } : {}, headers: { 'X-Tick-Secret': process.env.TICK_SECRET } });
  const out = { status: r.status(), body: await r.json().catch(() => null) };
  await ctx.dispose();
  return out;
}

/** A correctly signed but already expired session cookie (same SESSION_SECRET as API and proxy) for the session-expiry journeys. */
export async function expiredSessionCookie(role = 'cs_agent') {
  const { SignJWT } = require('jose');
  const now = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({ email: EMAILS[role], name: role, role, csrf: 'x' })
    .setProtectedHeader({ alg: 'HS256' }).setSubject('USR-EXPIRED').setJti(`expired-${uniq()}`).setAudience('staff-session')
    .setIssuedAt(now - 9 * 3600).setExpirationTime(now - 3600).sign(new TextEncoder().encode(process.env.SESSION_SECRET));
  return { name: 'lml_session', value: token, domain: 'localhost', path: '/', httpOnly: true, secure: false, sameSite: 'Lax' };
}

/** A correctly signed but expired client update token (exp is checked before the jti lookup, so any jti works). */
export async function expiredUpdateToken(orderId = 'ORD-20261208-0001') {
  const { SignJWT } = require('jose');
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ fields: ['destination.pincode'] }).setProtectedHeader({ alg: 'HS256' }).setSubject(orderId).setJti(`expired-${uniq()}`)
    .setAudience('order-update').setIssuedAt(now - 80 * 3600).setExpirationTime(now - 8 * 3600).sign(new TextEncoder().encode(process.env.UPDATE_TOKEN_SECRET));
}

/** The review queue is paged at 50 and due-first, so needs_review orders left by earlier projects push a fresh order off page 1.
 *  Discard every other open needs_review order (scratch DB only) so the UI journey sees its own order. */
export async function drainReviewQueue(cs, keepId) {
  for (let round = 0; round < 10; round++) {
    const list = (await cs.get('/api/orders?status=needs_review&page_size=100')).body.data ?? [];
    const others = list.filter((o) => o.order_id !== keepId);
    if (!others.length) return;
    for (const o of others) await cs.post(`/api/orders/${o.order_id}/discard`, { reason: 'E2E isolation: clearing earlier test orders' });
  }
}
