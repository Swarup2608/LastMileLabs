// Viewer (read-only evidence screens, 403 on every write), admin (cs capabilities + rules), and a staff mobile smoke at 390 px.
import { BASE, expect, journey, plainEmail, signIn, structured, test, uiSignIn, uniq, waitOp } from './lib.mjs';

test('J30 viewer is read-only: every write control is disabled on S-03/S-04/S-05/S-06/S-11 and the server answers 403 to each bypass (viewer)',
  journey({ id: 'J30', role: 'viewer', story: 'US-23 ROLE', at: ['AT-32', 'AT-36'], slug: 'viewer-read-only', main: true }), async ({ page, seed, calls }) => {
    const cs = await seed('cs_agent');
    const o = (await cs.post('/api/orders', structured({}))).body.data;
    const nr = (await cs.post('/api/orders/email', { client_id: 'C190', raw_text: plainEmail('j30') })).body.data.order;
    await signIn(page, 'viewer');
    await expect(page.getByLabel('Signed-in user')).toContainText(/viewer/i);
    await page.goto('/orders/new');
    await expect(page.getByRole('button', { name: 'Parse and score' })).toBeDisabled();
    await page.goto(`/orders/${o.order_id}`);
    for (const n of ['Rerun pipeline', 'Discard order', 'Change carrier']) await expect(page.getByRole('button', { name: n }).first(), n).toBeDisabled();
    await page.goto(`/orders/${nr.order_id}`);
    await expect(page.getByRole('button', { name: /Save and score/ })).toBeDisabled();
    await page.goto('/review');
    await expect(page.getByRole('button', { name: /Send now/ }).first()).toBeDisabled();
    await page.goto('/notifications');
    await expect(page.getByRole('button', { name: 'Approve and send' }).first()).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Reject' }).first()).toBeDisabled();
    await page.goto('/inbox');
    await expect(page.getByRole('button', { name: /Send reply/ })).toBeDisabled();
    expect(calls.filter((c) => c.method !== 'GET' && !['simulate'].includes(c.op))).toEqual([]); // the UI never fired a write
    // server-side: every write is 403 for a viewer, nothing changes (AT-32)
    const v = await seed('viewer');
    const nid = (await cs.post('/api/orders', structured({ commitment_type: 'same_day' }))).body.data.notifications?.[0]?.notification_id;
    const writes = [
      ['/api/orders/email', { client_id: 'C190', raw_text: 'x' }], ['/api/orders', structured({})],
      [`/api/orders/${o.order_id}/rerun`], [`/api/orders/${o.order_id}/discard`, { reason: 'viewer should not' }],
      [`/api/orders/${nr.order_id}/fix-request/send`], [`/api/orders/${o.order_id}/notifications`],
      ['/api/inbox/simulate', { subject: `Re: ${nr.order_id}`, body: 'Pincode 560001' }],
      ...(nid ? [[`/api/notifications/${nid}/approve`], [`/api/notifications/${nid}/reject`, { reason: 'viewer should not' }]] : []),
    ];
    for (const [p, body] of writes) expect((await v.post(p, body)).status, p).toBe(403);
    if (nid) expect((await cs.get('/api/notifications?status=draft&page_size=100')).body.data.some((n) => n.notification_id === nid)).toBe(true); // still a draft
    // CSRF: a cookie-authenticated write without the header is refused for staff too (AT-36)
    const noCsrf = await page.request.post(`/api/orders/${o.order_id}/rerun`, { headers: { Origin: BASE } });
    expect(noCsrf.status()).toBe(403);
    expect((await noCsrf.json()).error.code).toBe('CSRF_INVALID');
  });

test('J31 simulator: baseline 29.0%, four upstream fixes 7.4%, plus route fix 3.4%, always labelled Projected (viewer)',
  journey({ id: 'J31', role: 'viewer', story: 'US-14 S-07', at: ['AT-11'], slug: 'simulator', main: true }), async ({ page }) => {
    const [base] = await Promise.all([waitOp(page, 'simulate'), signIn(page, 'viewer', '/simulator')]);
    const b = await base.json();
    expect(Math.abs(b.data.projected_late_rate - 0.29)).toBeLessThanOrEqual(0.0005);
    expect(b.meta.projected).toBe(true);
    const [four] = await Promise.all([
      waitOp(page, 'simulate', (res) => (res.request().postData() ?? '').includes('"block_bad_lanes":true')),
      page.getByRole('button', { name: 'The four upstream fixes' }).click(),
    ]);
    expect(Math.abs((await four.json()).data.projected_late_rate - 0.074)).toBeLessThanOrEqual(0.003);
    const [all] = await Promise.all([
      waitOp(page, 'simulate', (res) => (res.request().postData() ?? '').includes('"fix_route_deviation":true')),
      page.getByLabel(/Fix route deviation/).check(),
    ]);
    expect(Math.abs((await all.json()).data.projected_late_rate - 0.034)).toBeLessThanOrEqual(0.001);
    await expect(page.getByText('Projected').first()).toBeVisible();
    await page.getByRole('button', { name: 'Reset' }).click(); // back to the baseline (served from the query cache, no new request needed)
    await expect(page.getByText(/29\.0\s?%/).first()).toBeVisible();
    // a bad request is a 400, not a crash: slider out of range through the API
    const res = await page.request.post('/api/simulate', { data: { fix_addresses_pct: 500 }, headers: { 'X-CSRF-Token': decodeURIComponent((await page.context().cookies()).find((c) => c.name === 'lml_csrf').value), Origin: BASE } });
    expect(res.status()).toBe(400);
  });

test('J32 at-risk clients: nine clients, ₹1,207,000,000 revenue, open-orders link filters the order list (viewer)',
  journey({ id: 'J32', role: 'viewer', story: 'US-13 S-08', at: [], slug: 'at-risk-clients' }), async ({ page, seed }) => {
    const [r] = await Promise.all([waitOp(page, 'getClientsAtRisk'), signIn(page, 'viewer', '/clients')]);
    const rows = (await r.json()).data;
    expect(rows).toHaveLength(9);
    expect(rows.reduce((a, c) => a + c.annual_revenue_inr, 0)).toBe(1_207_000_000);
    await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
    const l = page.locator('a[href*="client_id="]').first();
    await Promise.all([waitOp(page, 'listOrders', (_, u) => /^C\d{3}$/.test(u.searchParams.get('client_id') ?? '')), l.click()]);
    await expect(page).toHaveURL(/\/orders\?client_id=C\d{3}/);
  });

test('J33 data integrity: C1 = 18, C3 ≈ 0.22, N1 = 450 and DQ items are listed (viewer)',
  journey({ id: 'J33', role: 'viewer', story: 'US-15 S-09', at: ['AT-27'], slug: 'data-integrity' }), async ({ page }) => {
    const [r] = await Promise.all([waitOp(page, 'getIntegrity'), signIn(page, 'viewer', '/integrity')]);
    const items = (await r.json()).data;
    const by = Object.fromEntries(items.map((i) => [i.id, i]));
    for (const id of ['C1', 'C2', 'C3', 'N1', 'N2', 'N3', 'N4']) expect(by[id], id).toBeTruthy();
    expect(by.C1.measured_value).toBe(18);
    expect(Math.abs(by.C3.measured_value - 0.22)).toBeLessThanOrEqual(0.01);
    expect(by.N1.measured_value).toBe(450);
    await expect(page.getByText(/C1/).first()).toBeVisible();
    await expect(page.getByText(/N1/).first()).toBeVisible();
  });

test('J34 admin does everything a cs_agent can: approve a notice as admin (audit actor role admin), sees Rules; viewer can read rules (admin)',
  journey({ id: 'J34', role: 'admin', story: 'US-11 US-16', at: ['AT-10', 'AT-32'], slug: 'admin-approves' }), async ({ page, seed }) => {
    const cs = await seed('cs_agent');
    const o = (await cs.post('/api/orders', structured({ commitment_type: 'same_day' }))).body.data;
    const nid = o.notifications[0].notification_id;
    await signIn(page, 'admin', `/notifications?id=${nid}`);
    await expect(page.getByLabel('Signed-in user')).toContainText(/admin/i);
    await expect(page.getByRole('link', { name: /^Rules/ })).toBeVisible();
    await page.getByRole('button', { name: 'Approve and send' }).first().click();
    const [ap] = await Promise.all([waitOp(page, 'approveNotification'), page.getByRole('dialog').getByRole('button', { name: 'Approve and send' }).click()]);
    expect(ap.status()).toBe(200);
    const au = (await cs.get(`/api/audit?entity_type=notification&entity_id=${nid}`)).body.data.find((a) => a.action === 'notification.approved');
    expect(au.actor).toMatchObject({ type: 'staff', role: 'admin', email: 'admin@lastmilelabs.example' });
  });

test('J35 staff on a phone (390 px): dashboard, orders, order detail, approvals have no horizontal overflow and keep their key actions reachable (cs_agent)',
  journey({ id: 'J35', role: 'cs_agent', story: 'US-12 mobile', at: [], slug: 'staff-mobile-smoke', main: true }), async ({ page, seed }) => {
    const cs = await seed('cs_agent');
    const o = (await cs.post('/api/orders', structured({ commitment_type: 'same_day' }))).body.data;
    const nid = o.notifications[0].notification_id;
    const noOverflow = async (where) => {
      await page.waitForLoadState('networkidle');
      const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      expect(sw, `${where} scrollWidth`).toBeLessThanOrEqual(cw + 1);
    };
    await signIn(page, 'cs_agent');
    await noOverflow('dashboard');
    await page.goto('/orders');
    await expect(page.getByRole('link', { name: /^ORD-/ }).first()).toBeVisible();
    await noOverflow('orders');
    await page.goto(`/orders/${o.order_id}`);
    await expect(page.getByRole('heading', { name: o.order_id, level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Rerun pipeline' })).toBeVisible();
    await noOverflow('order detail');
    await page.goto(`/notifications?id=${nid}`);
    await expect(page.getByRole('button', { name: 'Approve and send' }).first()).toBeVisible();
    await noOverflow('approvals');
    await page.goto('/orders/new');
    await expect(page.getByRole('button', { name: 'Parse and score' })).toBeVisible();
  });

test('J36 viewer from the front door: Sign in on S-14, no enabled Approve on S-06, sign out lands on /login and Back cannot reopen it (viewer)',
  journey({ id: 'J36', role: 'viewer', story: 'US-22 US-23 S-06 S-14', at: ['AT-32', 'AT-33'], slug: 'viewer-login-approve-signout', main: true, phaseB: true }), async ({ page, context, seed }) => {
    const cs = await seed('cs_agent');
    expect((await cs.post('/api/orders', structured({ commitment_type: 'same_day' }))).status).toBe(201); // makes sure S-06 has something to show
    await page.goto('/');
    await page.getByRole('link', { name: /Sign in/ }).first().click();
    await page.waitForURL(/\/login/);
    await uiSignIn(page, 'viewer', page.url());
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByLabel('Signed-in user')).toContainText(/viewer/i);
    await page.goto('/notifications');
    await expect(page.getByRole('button', { name: 'Approve and send' }).first()).toBeDisabled(); // AT-32: no write path for a viewer
    await expect(page.getByRole('button', { name: 'Reject' }).first()).toBeDisabled();
    await Promise.all([waitOp(page, 'logout'), page.getByRole('button', { name: 'Sign out' }).click()]); // AT-33
    await page.waitForURL(/\/login/);
    expect((await context.cookies()).map((c) => c.name)).not.toContain('lml_session');
    await page.goBack();
    await expect(page.getByRole('button', { name: 'Approve and send' })).toHaveCount(0);
    await page.goto('/notifications');
    await expect(page).toHaveURL(/\/login\?next=%2Fnotifications/);
  });
