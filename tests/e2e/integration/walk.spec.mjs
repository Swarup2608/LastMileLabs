// Stage 8 browser walk, S-01..S-14 against the real API (mocks off). One journey per test, one video per test.
// Every /api/* exchange the browser makes is validated against openapi.yaml (request body, documented status,
// response schema, error envelope); responses forced by page.route carry `x-forced: 1` and are exempt.
// Tests are self-sufficient: data a journey needs is created through the API first, so one failure cannot cascade.
// Passwords come from the root .env (SEED_PASSWORD_*) and are typed into the form, never logged.
import { test as base, expect, request as pwRequest } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, checkExchange, opOf } from './contract.mjs';

if (existsSync(join(ROOT, '.env'))) process.loadEnvFile(join(ROOT, '.env'));
const BASE = (process.env.WEB_BASE ?? 'http://localhost:3100').replace(/\/$/, '');
const EMAILS = { viewer: 'viewer@lastmilelabs.example', cs_agent: 'cs@lastmilelabs.example', admin: 'admin@lastmilelabs.example' };
const PW = { viewer: process.env.SEED_PASSWORD_VIEWER, cs_agent: process.env.SEED_PASSWORD_CS_AGENT, admin: process.env.SEED_PASSWORD_ADMIN };

// ---------------------------------------------------------------- fixtures: contract recorder + API seeding
const test = base.extend({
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
    await new Promise((r) => setTimeout(r, 300)); // let in-flight body checks finish
    const summary = calls.map(({ body, ...c }) => c);
    await testInfo.attach('api-calls.json', { body: JSON.stringify(summary, null, 1), contentType: 'application/json' });
    const bad = summary.filter((c) => c.problems.length && !c.forced);
    expect(bad, `off-contract API exchanges:\n${bad.map((b) => `${b.method} ${b.path} ${b.status}: ${b.problems.join('; ')}`).join('\n')}`).toEqual([]);
  }, { auto: true }],
  /** API client for seeding, signed in as a role (cookies + CSRF), through the web origin. */
  seed: async ({}, use) => {
    const made = [];
    await use(async (role) => {
      const ctx = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE }, storageState: { cookies: await sessionCookies(role), origins: [] } });
      made.push(ctx);
      const csrf = async () => decodeURIComponent((await ctx.storageState()).cookies.find((c) => c.name === 'lml_csrf').value);
      return {
        get: async (p) => (await ctx.get(p)).json(),
        post: async (p, data) => { const res = await ctx.post(p, { data, headers: { 'X-CSRF-Token': await csrf() } }); return { status: res.status(), body: await res.json().catch(() => null) }; },
        logout: async () => (await ctx.post('/api/auth/logout', { headers: { 'X-CSRF-Token': await csrf() } })).status(),
      };
    });
    for (const c of made) await c.dispose();
  },
});

const waitOp = (page, op, pred = () => true) =>
  page.waitForResponse((r) => { const u = new URL(r.url()); return opOf(r.request().method(), u.pathname)?.id === op && pred(r, u); }, { timeout: 45_000 });
// The API allows 20 logins per IP per 15 min (all outcomes, BLUEPRINT R-AUTH), so journeys reuse one API session per role
// (cached for the worker; workers = 1). Only the journeys about authentication type into the login form (uiSignIn).
const SESSIONS = {};
async function sessionCookies(role) {
  if (!SESSIONS[role]) {
    const ctx = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
    const r = await ctx.post('/api/auth/login', { data: { email: EMAILS[role], password: PW[role] } });
    expect(r.status(), `API login ${role}`).toBe(200);
    SESSIONS[role] = (await ctx.storageState()).cookies;
    await ctx.dispose();
  }
  return SESSIONS[role];
}
/** Signed-in start for a journey: the role's session cookies, then the dashboard (the post-login landing). */
async function signIn(page, role) {
  await page.context().addCookies(await sessionCookies(role));
  await page.goto('/dashboard');
  await page.waitForURL(/\/dashboard/);
}
/** A real sign-in through the S-14 form (fresh session). */
async function uiSignIn(page, role) {
  await page.goto('/login');
  await page.locator('#email').fill(EMAILS[role]);
  await page.locator('#pw').fill(PW[role]);
  await Promise.all([waitOp(page, 'login'), page.getByRole('button', { name: 'Sign in' }).click()]);
  await page.waitForURL(/\/dashboard/);
}
const video = (slug) => ({ annotation: { type: 'video', description: slug } });
const freeText = (tag, place = 'Plot 9, Koramangala, Bengaluru') => `${tag} ${Date.now().toString(36)}: please send 6 Steel storage rack tomorrow. Deliver to: ${place}`;
/** Fills every enabled visible input/select in `scope` with a valid value for its kind. */
async function fillAll(scope) {
  for (const el of await scope.locator('select:enabled').all()) if (await el.isVisible()) await el.selectOption({ index: 1 });
  for (const el of await scope.locator('input:enabled:not([type=hidden]):not([type=checkbox]):not([type=radio])').all()) {
    if (!(await el.isVisible())) continue;
    const key = `${await el.getAttribute('id')} ${await el.evaluate((e) => e.labels?.[0]?.textContent ?? '')}`.toLowerCase();
    await el.fill(/pincode/.test(key) ? '560034' : /contact|phone|email/.test(key) ? '9845012345' : /qty|quantity/.test(key) ? '5' : /street/.test(key) ? '14 Residency Road' : 'Steel storage rack');
  }
}

// ================================================================ public
test('S-13 landing: measured headline rendered on the server, no error block (anonymous)', video('S-13-landing-headline'), async ({ page }) => {
  const res = await page.goto('/');
  expect(res.status()).toBe(200);
  expect(await res.text()).toMatch(/29(\.0)?%/); // late rate in the SSR HTML (indexable, LCP = text)
  await expect(page.getByRole('link', { name: /Sign in/ }).first()).toBeVisible();
  await expect(page.getByText('Figures unavailable')).toHaveCount(0);
  await expect(page.getByText(/Measured on synthetic data/i).first()).toBeVisible();
});

test('S-14 login: session gate, wrong password, empty fields, Use-button sign-in, cookie flags (cs_agent)', video('S-14-login-auth'), async ({ page, context }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard/);
  await page.locator('#email').fill(EMAILS.viewer);
  await page.locator('#pw').fill('definitely-wrong-123');
  const [bad] = await Promise.all([waitOp(page, 'login'), page.getByRole('button', { name: 'Sign in' }).click()]);
  expect(bad.status()).toBe(401);
  await expect(page.getByRole('alert').filter({ hasText: 'Email or password is incorrect' })).toBeVisible();
  await expect(page.locator('#pw')).toHaveValue('');
  await page.locator('#email').fill('');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#email')).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: `Use ${EMAILS.cs_agent}` }).click();
  await expect(page.locator('#email')).toHaveValue(EMAILS.cs_agent);
  await page.locator('#pw').fill(PW.cs_agent);
  await Promise.all([waitOp(page, 'login'), page.getByRole('button', { name: 'Sign in' }).click()]);
  await page.waitForURL(/\/dashboard/);
  const cookies = await context.cookies();
  const s = cookies.find((c) => c.name === 'lml_session'); const c = cookies.find((x) => x.name === 'lml_csrf');
  expect(s.httpOnly && s.sameSite === 'Lax').toBe(true);
  expect(c.httpOnly).toBe(false);
  await page.goto('/login');
  await expect(page).toHaveURL(/\/dashboard/);
});

test('S-12 client update link: describe → only listed fields → submit → thank you; reuse blocked; invalid link (client)', video('S-12-client-update-link'), async ({ page, seed }) => {
  const cs = await seed('cs_agent');
  const em = await cs.post('/api/orders/email', { client_id: 'C190', raw_text: freeText('S-12') });
  expect(em.status).toBe(201);
  const sent = await cs.post(`/api/orders/${em.body.data.order.order_id}/fix-request/send`);
  expect(sent.status).toBe(200);
  const link = sent.body.data.update_link;
  expect(link.startsWith(`${BASE}/update/`)).toBe(true); // PUBLIC_WEB_URL points at the web origin
  await page.setViewportSize({ width: 390, height: 844 });
  await Promise.all([waitOp(page, 'describeUpdateToken'), page.goto(link)]);
  await expect(page.locator('#u-destination-pincode')).toBeVisible();
  await expect(page.locator('#u-line-items')).toHaveCount(0); // I-05: bare line_items is never offered (it can't be submitted)
  await fillAll(page.locator('form'));
  const [r] = await Promise.all([waitOp(page, 'submitUpdateToken'), page.getByRole('button', { name: 'Send' }).click()]);
  expect(r.status(), `submit ${r.request().postData()} → ${await r.text()}`).toBe(200);
  await expect(page.getByRole('heading', { name: /Thank you/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: /Already received|not valid|expired/i }).first()).toBeVisible();
  const head = await page.request.get(link);
  expect(head.headers()['x-robots-tag']).toBe('noindex');
  await page.goto('/update/not-a-real-token');
  await expect(page.getByRole('heading', { name: /isn.t valid/ })).toBeVisible();
});

// ================================================================ cs_agent journeys
test('S-01 dashboard: today KPIs, at-risk orders, summary, heatmap, LLM-degraded banner (cs_agent)', video('S-01-dashboard'), async ({ page, calls }) => {
  await signIn(page, 'cs_agent');
  await page.waitForLoadState('networkidle');
  const seen = new Set(calls.map((c) => c.op));
  for (const op of ['getInsightsToday', 'listOrders', 'getInsightsSummary', 'getCarrierRegion', 'getHealth', 'getMe']) expect(seen, op).toContain(op);
  const atRisk = calls.find((c) => c.op === 'listOrders' && /scope=today/.test(c.path));
  expect(decodeURIComponent(atRisk.path)).toMatch(/risk_level=HIGH,MEDIUM.*sort=rupees_at_risk_desc|sort=rupees_at_risk_desc.*risk_level=HIGH,MEDIUM/);
  await expect(page.getByRole('region', { name: 'At-risk orders today' }).getByRole('link', { name: /^ORD-/ }).first()).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /LLM/ }).first()).toBeVisible(); // AT-09
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0); // ignore Next's empty route announcer
});

test('S-04 order detail from a dashboard row: parsed fields with provenance, audit timeline, not-found (cs_agent)', video('S-04-order-detail'), async ({ page }) => {
  await signIn(page, 'cs_agent');
  const link = page.getByRole('region', { name: 'At-risk orders today' }).getByRole('link', { name: /^ORD-/ }).first();
  const id = (await link.innerText()).trim();
  await Promise.all([waitOp(page, 'getOrder'), waitOp(page, 'listAudit'), link.click()]);
  await expect(page).toHaveURL(new RegExp(`/orders/${id}`));
  const contactRow = page.locator('tr', { has: page.locator('td', { hasText: /^Contact$/ }) }).first();
  await expect(contactRow).not.toHaveText(/—\s*$/); // provenance chip present (integration fix I-02)
  const lineRow = page.locator('tr', { has: page.locator('td', { hasText: /^Line 1$/ }) }).first();
  await expect(lineRow).not.toHaveText(/—\s*$/);
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0); // ignore Next's empty route announcer
  const [nf] = await Promise.all([waitOp(page, 'getOrder'), page.goto('/orders/ORD-20991231-9999')]);
  expect(nf.status()).toBe(404);
  await expect(page.getByText(/doesn.t exist|not found/i).first()).toBeVisible();
});

test('S-02 orders list: server-side search, paging and status filter (cs_agent)', video('S-02-orders-search-paging'), async ({ page, calls }) => {
  const sent = (pred) => calls.find((c) => c.op === 'listOrders' && c.status === 200 && c.body && pred(new URL(c.path, BASE).searchParams));
  await signIn(page, 'cs_agent');
  await page.goto('/orders');
  await expect.poll(() => !!sent((q) => q.get('page_size') === '25' && !q.get('q'))).toBe(true);
  const box = page.getByPlaceholder('Search order ID, client or city');
  await box.fill('Bengal');
  await expect(page).toHaveURL(/q=Bengal/);
  await expect.poll(() => !!sent((q) => q.get('q') === 'Bengal'), { timeout: 30_000 }).toBe(true);
  const n = sent((q) => q.get('q') === 'Bengal').body.data.length;
  await expect(page.getByRole('link', { name: /^ORD-/ })).toHaveCount(Math.min(n, 25));
  await box.fill('');
  await expect(page).not.toHaveURL(/q=/);
  await page.getByRole('button', { name: 'Next' }).first().click(); // pagination is rendered above and below the table
  await expect.poll(() => !!sent((q) => q.get('page') === '2'), { timeout: 30_000 }).toBe(true);
  await page.locator('#st').selectOption('needs_review');
  await expect.poll(() => !!sent((q) => q.get('status') === 'needs_review'), { timeout: 30_000 }).toBe(true);
  await expect(page.getByRole('link', { name: /^ORD-/ }).first()).toBeVisible();
});

test('S-03 free-text intake: client combobox, parse and score → needs_review with missing fields (cs_agent)', video('S-03-free-text-intake'), async ({ page }) => {
  await signIn(page, 'cs_agent');
  await page.goto('/orders/new');
  const combo = page.getByRole('combobox');
  await combo.click();
  await Promise.all([waitOp(page, 'listClients', (_, u) => (u.searchParams.get('q') ?? '').startsWith('Ash')), combo.fill('Ashoka')]);
  const opt = page.getByRole('option', { name: /Ashoka/ }).first();
  await opt.waitFor();
  await opt.dispatchEvent('mousedown'); // options pick on mousedown, before the input's blur closes the list
  await expect(combo).toHaveValue(/^C\d{3} · Ashoka/);
  await page.getByLabel(/Message text/).fill(freeText('S-03'));
  const [r] = await Promise.all([waitOp(page, 'createEmailOrder'), page.getByRole('button', { name: 'Parse and score' }).click()]);
  expect(r.status()).toBe(201);
  await expect(page.getByText(/Parsed · needs review/)).toBeVisible();
  await expect(page.getByText('Rule-based extractor').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open order and fill the missing fields' })).toHaveAttribute('href', /^\/orders\/ORD-/);
});

test('S-03 structured intake → scored order → S-04 shipment card Check stock (cs_agent)', video('S-03-structured-intake-stock'), async ({ page }) => {
  await signIn(page, 'cs_agent');
  await page.goto('/orders/new');
  await page.getByRole('tab', { name: /Structured/ }).click();
  await page.locator('select').filter({ hasText: 'Choose a client' }).selectOption({ index: 1 });
  await page.locator('#s-city').selectOption('Hyderabad');
  await page.getByLabel('Street').fill('12 Banjara Hills Road');
  await page.getByLabel('Pincode').fill('500034');
  const contact = page.getByLabel(/Contact/).first();
  if (await contact.count()) await contact.fill('9845012345');
  await page.locator('select').filter({ hasText: 'Choose a product' }).first().selectOption({ index: 1 });
  await page.getByLabel('Quantity, line 1').fill('3');
  const [r] = await Promise.all([waitOp(page, 'createOrder'), page.getByRole('button', { name: 'Create and score' }).click()]);
  expect(r.status()).toBe(201);
  const id = (await r.json()).data.order_id;
  await Promise.all([waitOp(page, 'getOrder'), page.goto(`/orders/${id}`)]);
  const [inv] = await Promise.all([waitOp(page, 'checkInventory'), page.getByRole('button', { name: 'Check stock' }).first().click()]);
  expect(inv.status()).toBe(200);
  await expect(page.getByText(/Synthetic stock, read-only/).first()).toBeVisible();
});

test('S-05 review queue: due-first order, Send now → fix request sent (toast names the actor, status sent_simulated) (cs_agent)', video('S-05-review-send-now'), async ({ page, seed }) => {
  const cs = await seed('cs_agent');
  await cs.post('/api/orders/email', { client_id: 'C190', raw_text: freeText('S-05') }); // guarantees at least one unsent draft
  await signIn(page, 'cs_agent');
  const [l] = await Promise.all([waitOp(page, 'listOrders', (_, u) => u.searchParams.get('status') === 'needs_review' && u.searchParams.get('sort') === 'due_at_asc'), page.goto('/review')]);
  // due-first: the first order whose fix request is still a draft with an auto-send deadline (demo-batch drafts have no
  // deadline and show "Draft · demo, no auto-send" without a countdown, by design)
  // (the API's sweeper skips demo_batch drafts too: fix-requests.ts `demo_batch: { $ne: true }`)
  const id = (await l.json()).data.find((o) => o.fix_request?.status === 'draft' && !o.demo_batch)?.order_id;
  expect(id, 'no needs_review order with a draft fix request').toBeTruthy();
  const row = page.getByRole('link', { name: id }).locator('xpath=ancestor::tr[1]');
  await expect(row).toBeVisible();
  await expect(row.getByRole('timer')).toBeVisible();
  const [s] = await Promise.all([waitOp(page, 'sendFixRequest'), row.getByRole('button', { name: /Send now/ }).click()]);
  expect(s.status()).toBe(200);
  // toast names the actor; the order then re-sorts to the end of the due-first queue (a sent request has no deadline)
  await expect(page.getByText(`${id}: fix request sent (simulated) by`).first()).toBeVisible();
  const after = await (await page.request.get(`/api/orders/${id}`)).json();
  expect(after.data.fix_request.status).toBe('sent_simulated');
});

test('S-11 simulated inbox: reply with ORD ref fills the order; unknown ref → 404 notice (cs_agent)', video('S-11-inbox-reply'), async ({ page, seed }) => {
  const cs = await seed('cs_agent');
  const id = (await cs.post('/api/orders/email', { client_id: 'C190', raw_text: freeText('S-11', '7 MG Road, Bengaluru') })).body.data.order.order_id;
  await signIn(page, 'cs_agent');
  await page.goto('/inbox');
  await page.getByLabel('Subject').fill(`Re: ${id} address`);
  await page.getByLabel('Body').fill('Pincode 560001, call 9845012345');
  const [r] = await Promise.all([waitOp(page, 'simulateInboundReply'), page.getByRole('button', { name: /Send reply/ }).click()]);
  expect(r.status()).toBe(200);
  await expect(page.getByText(id).first()).toBeVisible();
  await page.getByLabel('Subject').fill('Re: ORD-20990101-0001 address');
  const [r2] = await Promise.all([waitOp(page, 'simulateInboundReply'), page.getByRole('button', { name: /Send reply/ }).click()]);
  expect(r2.status()).toBe(404);
  await expect(page.getByRole('alert').filter({ hasText: /No order reference found/ })).toBeVisible();
});

test('S-06 approvals: edit a draft, approve with confirm (approver = session user), reject with reason (cs_agent)', video('S-06-approvals'), async ({ page }) => {
  await signIn(page, 'cs_agent');
  const [l] = await Promise.all([waitOp(page, 'listNotifications'), page.goto('/notifications')]);
  expect((await l.json()).data.some((n) => n.status === 'draft')).toBe(true);
  await page.waitForLoadState('networkidle');
  const subj = page.locator('#ntf-subject');
  if (await subj.count()) {
    await subj.fill('Update on your Last Mile Labs order');
    const save = page.getByRole('button', { name: /^Save/ }).first();
    if ((await save.count()) && (await save.isEnabled())) await Promise.all([waitOp(page, 'updateNotificationDraft'), save.click()]);
  }
  await page.getByRole('button', { name: 'Approve and send' }).first().click();
  const dialog = page.getByRole('dialog', { name: /Approve and send this notice/ });
  const [a] = await Promise.all([waitOp(page, 'approveNotification'), dialog.getByRole('button', { name: 'Approve and send' }).click()]);
  expect(a.status()).toBe(200);
  expect((await a.json()).data.approved_by.email).toBe(EMAILS.cs_agent); // AT-10c
  await page.getByRole('button', { name: 'Reject' }).first().click();
  await page.locator('#dr-r').fill('Facts changed, redraft tomorrow');
  const [rj] = await Promise.all([waitOp(page, 'rejectNotification'), page.getByRole('dialog').getByRole('button', { name: /Reject/ }).last().click()]);
  expect(rj.status()).toBe(200);
});

// ================================================================ viewer / admin journeys
test('S-07 simulator: four upstream fixes → projected 7.4%, labelled Projected (viewer)', video('S-07-simulator'), async ({ page }) => {
  await signIn(page, 'viewer');
  await Promise.all([waitOp(page, 'simulate'), page.goto('/simulator')]);
  const [r] = await Promise.all([
    waitOp(page, 'simulate', (res) => (res.request().postData() ?? '').includes('"block_bad_lanes":true')),
    page.getByRole('button', { name: 'The four upstream fixes' }).click(),
  ]);
  const b = await r.json();
  expect(Math.abs(b.data.projected_late_rate - 0.074)).toBeLessThanOrEqual(0.003); // AT-11
  expect(b.meta.projected).toBe(true);
  await expect(page.getByText('Projected').first()).toBeVisible();
});

test('S-08 at-risk clients → open orders link filters S-02 by client (viewer)', video('S-08-clients-to-orders'), async ({ page }) => {
  await signIn(page, 'viewer');
  await Promise.all([waitOp(page, 'getClientsAtRisk'), page.goto('/clients')]);
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0); // ignore Next's empty route announcer
  const l = page.locator('a[href*="client_id="]').first();
  await Promise.all([waitOp(page, 'listOrders', (_, u) => /^C\d{3}$/.test(u.searchParams.get('client_id') ?? '')), l.click()]);
  await expect(page).toHaveURL(/\/orders\?client_id=C\d{3}/);
});

test('S-09 data integrity: C1–C3, N1–N4 and DQ items load (viewer)', video('S-09-integrity'), async ({ page }) => {
  await signIn(page, 'viewer');
  await Promise.all([waitOp(page, 'getIntegrity'), page.goto('/integrity')]);
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0); // ignore Next's empty route announcer
  await expect(page.getByText(/N1|C1/).first()).toBeVisible();
});

test('S-10 rules: versions and values, read-only with no activate control (admin)', video('S-10-rules'), async ({ page }) => {
  await signIn(page, 'admin');
  await Promise.all([waitOp(page, 'listRules'), page.goto('/rules')]);
  await expect(page.getByText('cutoff_hour')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Activate/ })).toHaveCount(0); // D-17: admin API only
  await expect(page.getByLabel('Signed-in user')).toContainText(/admin/i);
});

test('ROLE viewer: every write control is disabled in the UI and the server refuses a bypass with 403 (viewer)', video('ROLE-viewer-read-only'), async ({ page, context, calls }) => {
  await signIn(page, 'viewer');
  await page.goto('/orders/new');
  await expect(page.getByRole('button', { name: 'Parse and score' })).toBeDisabled();
  await Promise.all([waitOp(page, 'listOrders'), page.goto('/review')]);
  const send = page.getByRole('button', { name: /Send now/ }).first();
  if (await send.count()) await expect(send).toBeDisabled();
  await Promise.all([waitOp(page, 'listNotifications'), page.goto('/notifications')]);
  const ap = page.getByRole('button', { name: 'Approve and send' }).first();
  if (await ap.count()) await expect(ap).toBeDisabled();
  await page.goto('/inbox');
  await expect(page.getByRole('button', { name: /Send reply/ })).toBeDisabled();
  expect(calls.filter((c) => c.method !== 'GET' && !['login', 'simulate'].includes(c.op))).toEqual([]);
  const csrf = decodeURIComponent((await context.cookies()).find((c) => c.name === 'lml_csrf').value);
  const r = await page.request.post('/api/inbox/simulate', { headers: { 'X-CSRF-Token': csrf, Origin: BASE }, data: { subject: 'Re: ORD-20990101-0001', body: 'x' } });
  expect(r.status()).toBe(403);
});

test('S-01 dashboard at 375 px: no horizontal overflow (admin)', video('S-01-dashboard-mobile'), async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await signIn(page, 'admin');
  await page.waitForLoadState('networkidle');
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(sw).toBeLessThanOrEqual(cw + 1);
});

// ================================================================ error states and auth edge cases
test('ERR S-01/S-02/S-06 designed error states: 500 + Retry, network down, 403 on approve (cs_agent)', video('ERR-500-network-403'), async ({ page }) => {
  // route first, so the very first dashboard load already gets the 500 (query + its one retry)
  await page.route('**/api/insights/today', (rt) => rt.fulfill({ status: 500, contentType: 'application/json', headers: { 'x-forced': '1' }, body: JSON.stringify({ error: { code: 'INTERNAL', message: 'Forced failure for the integration check.' } }) }));
  await signIn(page, 'cs_agent');
  await expect(page.getByRole('alert').filter({ hasText: /KPIs didn.t load/ }).first()).toBeVisible();
  const alert = page.getByRole('alert').filter({ hasText: 'Forced failure for the integration check.' }).first();
  await expect(alert).toBeVisible();
  await page.unroute('**/api/insights/today');
  await Promise.all([waitOp(page, 'getInsightsToday', (r) => r.status() === 200), alert.getByRole('button', { name: /Retry/ }).click()]);
  await page.route('**/api/orders?*', (rt) => rt.abort('connectionrefused'));
  await page.goto('/orders');
  await expect(page.getByRole('alert').filter({ hasText: /could not be reached/i }).first()).toBeVisible();
  await page.unroute('**/api/orders?*');
  await page.route('**/api/notifications/*/approve', (rt) => rt.fulfill({ status: 403, contentType: 'application/json', headers: { 'x-forced': '1' }, body: JSON.stringify({ error: { code: 'FORBIDDEN', message: 'Your role cannot approve notices.' } }) }));
  await Promise.all([waitOp(page, 'listNotifications'), page.goto('/notifications')]);
  await page.getByRole('button', { name: 'Approve and send' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve and send' }).click();
  await expect(page.getByText('Your role cannot approve notices.').first()).toBeVisible();
});

test('ERR S-04 stale version: fill fields gets 409 → reload prompt (cs_agent)', video('ERR-409-stale-version'), async ({ page, seed }) => {
  const cs = await seed('cs_agent');
  const id = (await cs.post('/api/orders/email', { client_id: 'C190', raw_text: freeText('S-04 stale', '3 Brigade Road, Bengaluru') })).body.data.order.order_id;
  await signIn(page, 'cs_agent');
  await page.route('**/api/orders/*/fields', (rt) => rt.fulfill({ status: 409, contentType: 'application/json', headers: { 'x-forced': '1' }, body: JSON.stringify({ error: { code: 'CONFLICT', message: 'This order changed since you opened it.' } }) }));
  await Promise.all([waitOp(page, 'getOrder'), page.goto(`/orders/${id}`)]);
  const form = page.getByRole('form', { name: 'Fill the missing fields' });
  await expect(form).toBeVisible();
  await fillAll(form);
  const [r] = await Promise.all([waitOp(page, 'updateOrderFields'), form.getByRole('button', { name: /Save/ }).click()]);
  expect(r.status()).toBe(409);
  await expect(page.getByRole('button', { name: 'Reload order' }).first()).toBeVisible();
});

test('AUTH session revoked on the server while the cookie still verifies → login with expired notice, no redirect loop (cs_agent)', video('AUTH-revoked-session-no-loop'), async ({ page, context, calls }) => {
  await uiSignIn(page, 'cs_agent');
  await Promise.all([waitOp(page, 'listOrders'), page.goto('/orders')]);
  const cookies = await context.cookies();
  const jar = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const csrf = decodeURIComponent(cookies.find((c) => c.name === 'lml_csrf').value);
  const out = await fetch(`${BASE}/api/auth/logout`, { method: 'POST', headers: { Cookie: jar, 'X-CSRF-Token': csrf, Origin: BASE } });
  expect(out.status).toBe(204); // jti revoked; the browser still holds the (validly signed) cookie
  const before = calls.length;
  // reload: the proxy still accepts the JWT and serves /orders, whose API calls now get 401 (a background refetch may
  // already have done this, which is equally valid; the outcome checked is the same)
  await page.reload().catch(() => null);
  await page.waitForURL(/\/login\?reason=expired&next=/);
  await expect(page.getByRole('status').filter({ hasText: /session ended/i })).toBeVisible();
  await page.waitForTimeout(3000);
  await expect(page).toHaveURL(/\/login\?reason=expired/);
  expect(calls.length - before).toBeLessThan(15); // before fix I-03 this looped /login ↔ /orders indefinitely
  await uiSignIn(page, 'cs_agent');
});

test('AUTH sign out: logout 204 → /login, staff pages redirect, old cookie revoked; dropped cookie → login (cs_agent)', video('AUTH-sign-out'), async ({ page, context }) => {
  await uiSignIn(page, 'cs_agent');
  const old = (await context.cookies()).find((c) => c.name === 'lml_session').value;
  const [r] = await Promise.all([waitOp(page, 'logout'), page.getByRole('button', { name: 'Sign out' }).click()]);
  expect(r.status()).toBe(204);
  await page.waitForURL(/\/login/);
  await page.waitForTimeout(1500); // in-flight refetches of the old screen answer 401 now
  await expect(page).not.toHaveURL(/reason=expired/); // I-06: a deliberate sign-out is not an "expired session"
  await expect(page.getByRole('status').filter({ hasText: /session ended/i })).toHaveCount(0);
  const me = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: `lml_session=${old}` } });
  expect(me.status).toBe(401);
  await page.goto('/review');
  await expect(page).toHaveURL(/\/login\?next=%2Freview/);
});
