// The recorded product walkthrough: one continuous take against the real stack (scratch DB lml_e2e, pinned 12:00 IST clock).
// Nothing is mocked. Accounts are the seeded ones (passwords from the root .env, typed into the real sign-in form, masked on screen).
// Step marks (seconds from the start of the video) are written to .out/marks.json by record.sh's caller for the README.
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASE, EMAILS, PW, demoEmail, publicBudget, tick, waitOp } from '../journeys/lib.mjs';
import { OVERLAY_SCRIPT } from './overlay.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const OUT = join(here, '.out');
const inr = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
const pct = (x, d = 1) => (x * 100).toFixed(d) + '%';

test('LastMile Labs Control Tower, end-to-end walkthrough', async ({ page, context }) => {
  test.setTimeout(420_000);
  await publicBudget();
  await context.addInitScript(OVERLAY_SCRIPT);
  const t0 = Date.now();
  const marks = [];
  const pause = (ms) => page.waitForTimeout(ms);
  let n = 0;
  const step = async (title, text, hold = 0) => {
    n += 1;
    marks.push({ n, title, at: +((Date.now() - t0) / 1000).toFixed(1) });
    await page.evaluate(([k, t]) => window.__demo?.caption(k, t), [`Step ${String(n).padStart(2, '0')} · ${title}`, text]);
    if (hold) await pause(hold);
  };
  const noCaption = () => page.evaluate(() => window.__demo?.caption(null));
  const card = (html) => page.evaluate((h) => window.__demo.showCard(h), html);
  const hideCard = () => page.evaluate(() => window.__demo.hideCard());
  const errorToasts = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errorToasts.push(m.text()); });

  const api = async (path) => (await (await page.request.get(path)).json()).data;
  const shot = (name) => page.screenshot({ path: join(OUT, 'shots', `${name}.png`) });
  mkdirSync(join(OUT, 'shots'), { recursive: true });
  const slowScroll = async (px, steps = 6) => { for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, px / steps); await pause(350); } };
  const signInUi = async (role) => {
    await page.goto('/login');
    await page.locator('#email').pressSequentially(EMAILS[role], { delay: 35 });
    await page.locator('#pw').pressSequentially(PW[role], { delay: 35 });
    await pause(400);
    await Promise.all([waitOp(page, 'login'), page.getByRole('button', { name: 'Sign in' }).click()]);
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  };

  // ---- title card over the landing page
  const head = (await (await page.request.get('/api/public/headline')).json()).data;
  await page.goto('/');
  await pause(4500);
  await hideCard();
  await pause(900);

  // ---- 1 landing
  await step('The problem, measured', `${head.deliveries.toLocaleString('en-IN')} deliveries, ${pct(head.late_rate)} late. Only ${pct(head.route_deviation_share, 2)} of lateness is routing; ${pct(head.upstream_four_share, 2)} starts upstream. Synthetic data, labelled.`);
  await pause(5500);
  await slowScroll(900, 6);
  await pause(2500);
  await page.mouse.wheel(0, -2000);
  await pause(800);

  // ---- 2 sign in
  await step('Sign in', 'A customer-service agent signs in with a real seeded account. Staff access is role-based.');
  await signInUi('cs_agent');
  await expect(page.getByRole('heading', { name: /^Today,/ })).toBeVisible();
  await pause(1200);

  // ---- 3 dashboard
  const before = await api('/api/insights/today');
  await step('Today at a glance', `${before.orders} orders today, ${before.by_risk.HIGH} HIGH risk, ${inr(before.rupees_at_risk_inr)} projected at risk. Every figure is labelled measured or projected.`);
  await pause(6500);
  await slowScroll(500, 4);
  await page.mouse.wheel(0, -1000);
  await pause(600);

  // ---- 4 paste the client email
  await step('A client email arrives', 'Rakesh from a client writes after the 08:00 cutoff, gives an address with no pincode, and asks for carrier D, a known bad lane to Delhi.');
  await page.getByRole('link', { name: /New order/i }).first().click().catch(() => page.goto('/orders/new'));
  await page.waitForURL(/\/orders\/new/);
  const combo = page.getByRole('combobox');
  await combo.click();
  await Promise.all([waitOp(page, 'listClients', (_, u) => (u.searchParams.get('q') ?? '').startsWith('Ash')), combo.fill('Ashoka')]);
  const opt = page.getByRole('option', { name: /Ashoka/ }).first();
  await opt.waitFor();
  await opt.dispatchEvent('mousedown');
  await pause(500);
  const email = [
    'Subject: PO 88231 - urgent dispatch, Delhi',
    'From: rakesh.menon@client.example',
    '',
    'Hello team,',
    'Please send 6 x Corrugated Box Small, same day.',
    'Ship to: 14 Connaught Place, Delhi, contact 9845012345.',
    'Use carrier D as usual.',
    '',
    'Thanks, Rakesh Menon',
  ].join('\n');
  await page.getByLabel(/Message text/).fill(email);
  await pause(3500);
  await step('Parse and score', 'The order is extracted from free text. Nothing is invented: the missing pincode stays missing.');
  const [created] = await Promise.all([waitOp(page, 'createEmailOrder'), page.getByRole('button', { name: 'Parse and score' }).click()]);
  expect(created.status()).toBe(201);
  const order = (await created.json()).data.order;
  const id = order.order_id;
  expect(order.status).toBe('needs_review');
  await expect(page.getByText(/Parsed · needs review/)).toBeVisible();
  await pause(6500);

  // ---- 5 needs_review + causes
  await step('Flagged for review, with causes', `${id} is held as needs_review. A fix request is drafted for the client and will auto-send if no one acts.`);
  await Promise.all([waitOp(page, 'getOrder').catch(() => null), page.goto(`/orders/${id}`)]);
  await expect(page.getByRole('heading', { name: id })).toBeVisible();
  await pause(2500);
  await slowScroll(500, 4);
  await pause(2500);
  await page.mouse.wheel(0, -1000);
  await pause(700);
  await Promise.all([waitOp(page, 'listOrders', (_, u) => u.searchParams.get('status') === 'needs_review'), page.goto('/review')]);
  await expect(page.getByRole('link', { name: id }).first()).toBeVisible();
  await pause(4500);

  // ---- 6 clock tick sends the fix request
  await step('Thirty minutes pass', 'Nobody answers, so the clock tick sends the fix request by itself. It asks for the pincode only: no ETA, no risk, no money.');
  const due = new Date(order.fix_request.due_at).getTime();
  const sent = await tick(new Date(due + 60_000).toISOString());
  expect(sent.status).toBe(200);
  const sentOrder = await api(`/api/orders/${id}`);
  expect(sentOrder.fix_request.status).toBe('sent_simulated');
  const link = sentOrder.fix_request.update_link;
  await page.goto(`/orders/${id}`);
  await expect(page.getByText(/Sent · waiting/).first()).toBeVisible();
  await page.getByText(/Sent · waiting/).first().scrollIntoViewIfNeeded();
  await pause(5500);

  // ---- 7 client opens the link
  await step('The client opens the link', 'No account needed. The link lists only the fields we are missing, and works once.');
  await context.clearCookies();
  await Promise.all([waitOp(page, 'describeUpdateToken'), page.goto(link)]);
  await expect(page.locator('#u-destination-pincode')).toBeVisible();
  await pause(3500);
  await page.locator('#u-destination-pincode').pressSequentially('110001', { delay: 160 });
  await pause(900);
  const [sub] = await Promise.all([waitOp(page, 'submitUpdateToken'), page.getByRole('button', { name: 'Send' }).click()]);
  expect(sub.status()).toBe(200);
  await expect(page.getByRole('heading', { name: /Thank you/ })).toBeVisible();
  await pause(4500);

  // ---- 8 re-scored
  await step('Back to the agent', 'The agent signs in again. The order re-scored itself the moment the pincode arrived.');
  await signInUi('cs_agent');
  await page.goto(`/orders/${id}`);
  await expect(page.getByText(/High risk|Will miss the promised date/).first()).toBeVisible();
  const scored = await api(`/api/orders/${id}`);
  expect(scored.risk.level).toBe('HIGH');
  await pause(1500);
  await step('Scored HIGH, with the reason', `Cutoff missed and carrier D is a bad lane to Delhi. The suggested carrier is ${scored.shipments[0].suggestion.carrier_id}, and the table shows why D is ruled out.`);
  await pause(5500);
  await slowScroll(500, 5);
  await pause(5500);

  // ---- 9 apply suggested carrier
  const riskBefore = scored.risk;
  await step('Apply the suggested carrier', 'One click switches D for the suggested carrier and re-scores. Honest result: the order stays HIGH, because the missed cutoff is still there.');
  await page.getByRole('button', { name: /Apply suggestion/ }).first().scrollIntoViewIfNeeded();
  await pause(1500);
  const [setC] = await Promise.all([waitOp(page, 'setShipmentCarrier'), page.getByRole('button', { name: /Apply suggestion/ }).first().click()]);
  expect(setC.status()).toBe(200);
  const afterCarrier = await api(`/api/orders/${id}`);
  await pause(6500);
  await page.mouse.wheel(0, -1500);
  await pause(1500);
  await shot('after-carrier');

  // ---- 10 delay notice: stale draft is redrafted, then approved
  await step('The delay notice', 'The causes changed, so the earlier draft is marked stale. The agent redrafts it from the current facts.');
  const nid0 = afterCarrier.notifications.find((x) => x.status === 'draft')?.notification_id;
  await Promise.all([waitOp(page, 'listNotifications'), page.goto(nid0 ? `/notifications?id=${nid0}` : '/notifications')]);
  await expect(page.getByRole('heading', { name: id })).toBeVisible();
  await pause(2500);
  const redraft = page.getByRole('button', { name: 'Redraft from current facts' });
  if (await redraft.isVisible().catch(() => false)) {
    await pause(2500);
    const [rd] = await Promise.all([waitOp(page, 'createNotificationDraft'), redraft.click()]);
    await expect(page.getByRole('button', { name: 'Redraft from current facts' })).toHaveCount(0);
    await pause(1500);
    // The redraft is a new notification; open it explicitly so the story keeps approving this order, not the list's first item.
    const newId = (await rd.json()).data?.notification_id;
    if (newId) await Promise.all([waitOp(page, 'listNotifications'), page.goto(`/notifications?id=${newId}`)]);
  }
  await expect(page.getByRole('heading', { name: id })).toBeVisible();
  await step('Human approval is required', 'The draft names the new date and the reason. Nothing reaches the client until a person approves it.');
  await pause(6500);
  // The button sits at the panel's bottom edge, under the fixed bottom-right toast: wait for toasts to clear, then click.
  await expect(page.locator('[role="status"]').filter({ hasText: /redrafted/i })).toHaveCount(0, { timeout: 12_000 }).catch(() => {});
  const csApprove = page.getByRole('button', { name: 'Approve and send' }).first();
  await csApprove.scrollIntoViewIfNeeded();
  await pause(900);
  await csApprove.click({ timeout: 15_000 });
  await expect(page.getByRole('heading', { name: id })).toBeVisible();
  const dlg = page.getByRole('dialog', { name: /Approve and send this notice/ });
  await pause(2200);
  const [ap] = await Promise.all([waitOp(page, 'approveNotification'), dlg.getByRole('button', { name: 'Approve and send' }).click()]);
  expect(ap.status()).toBe(200);
  const sentN = (await ap.json()).data;
  expect(sentN.status).toBe('sent');
  await pause(1500);
  await step('Sent, and on the record', `Sent (simulated) and audited with the approver: ${sentN.approved_by.email}.`);
  await pause(5500);

  // ---- 11 dashboard
  await Promise.all([waitOp(page, 'getInsightsToday'), page.goto('/dashboard')]);
  const after = await api('/api/insights/today');
  await step('The numbers move', `Orders ${before.orders} to ${after.orders}, HIGH ${before.by_risk.HIGH} to ${after.by_risk.HIGH}, projected ₹ at risk ${inr(before.rupees_at_risk_inr)} to ${inr(after.rupees_at_risk_inr)}.`);
  await pause(7500);

  // ---- 12 sign out, viewer
  await step('A different role', 'The agent signs out. A viewer signs in: they can see everything and change nothing.');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL((u) => /^\/(login)?$/.test(u.pathname));
  await pause(1500);
  await signInUi('viewer');
  await pause(1500);
  await Promise.all([waitOp(page, 'listNotifications'), page.goto(`/notifications?id=${sentN.notification_id}`)]);
  await Promise.all([waitOp(page, 'getOrder').catch(() => null), page.goto(`/orders/${id}`)]);
  await expect(page.getByRole('heading', { name: id })).toBeVisible();
  await pause(1500);
  await step('Read-only for viewers', 'Write actions are disabled, with the reason shown. The API refuses them too.');
  await pause(3000);
  const hist = page.getByRole('tab', { name: 'History' });
  await page.goto('/notifications');
  await pause(1500);
  const approveBtn = page.getByRole('button', { name: 'Approve and send' }).first();
  if (await approveBtn.count()) { await expect(approveBtn).toBeDisabled(); await approveBtn.scrollIntoViewIfNeeded(); }
  else if (await hist.count()) await hist.click();
  await pause(5500);

  // ---- 13 simulator and clients
  await Promise.all([page.goto('/simulator?preset=4')]);
  await expect(page.getByRole('heading', { name: /What if we fixed the causes/ })).toBeVisible();
  await step('What if we fixed the causes?', 'The simulator is labelled projected: lateness falls from the measured level as upstream causes are fixed.');
  await pause(7500);
  await page.goto('/clients');
  await expect(page.getByRole('heading', { name: /threatening to leave/ })).toBeVisible();
  await step('The clients at stake', 'Nine accounts are threatening to leave. Every late order is a risk to one of them.');
  await pause(5500);
  await noCaption();

  // ---- end card
  const sim = await (await page.request.get('/api/insights/summary')).json().catch(() => null);
  void sim;
  await card(`<div class="eyebrow">Outcome</div><h1>Caught before it shipped</h1>
    <div class="grid">
      <div class="stat"><div class="n">${pct(head.late_rate)}</div><div class="l">of ${head.deliveries.toLocaleString('en-IN')} deliveries were late <span class="tag">measured</span></div></div>
      <div class="stat hi"><div class="n">${pct(head.upstream_four_share, 1)}</div><div class="l">of late orders start upstream, not in routing (${pct(head.route_deviation_share, 2)}) <span class="tag">measured</span></div></div>
      <div class="stat ok"><div class="n">${pct(head.projected_upstream_fix_late_rate, 1)}</div><div class="l">projected late rate with the upstream causes fixed <span class="tag">projected</span></div></div>
      <div class="stat"><div class="n">${inr(before.rupees_at_risk_inr)} to ${inr(after.rupees_at_risk_inr)}</div><div class="l">projected ₹ at risk today, after one demo order</div></div>
      <div class="stat"><div class="n">2 of 2</div><div class="l">client messages gated: fix request limited to the missing field, delay notice approved by a person</div></div>
      <div class="stat"><div class="n">${head.at_risk_clients}</div><div class="l">at-risk clients this protects</div></div>
    </div>
    <p class="note">Last Mile Labs Control Tower. Synthetic data. Messages are simulated.</p>`);
  marks.push({ n: n + 1, title: 'Outcome', at: +((Date.now() - t0) / 1000).toFixed(1) });
  await pause(9000);

  writeFileSync(join(OUT, 'marks.json'), JSON.stringify({ total: +((Date.now() - t0) / 1000).toFixed(1), marks, order_id: id, risk_before_carrier: riskBefore.level + ' p=' + riskBefore.p_late, risk_after_carrier: afterCarrier.risk.level + ' p=' + afterCarrier.risk.p_late }, null, 1));
  expect(errorToasts, 'console errors during the take').toEqual([]);
});
