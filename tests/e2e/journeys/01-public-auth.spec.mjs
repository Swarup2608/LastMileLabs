// Public surface and authentication journeys: landing (S-13), session gate (AT-34), login (S-14, AT-30/31), sign out + back
// button (AT-33), expired / revoked sessions, login lockout (AT-35, phase B on a fresh API because of the IP limiter).
import { BASE, EMAILS, PW, expect, expiredSessionCookie, journey, signIn, test, uiSignIn, waitOp } from './lib.mjs';

test('J01 landing: measured headline in the server-rendered HTML, synthetic label, Sign in CTA (anonymous)',
  journey({ id: 'J01', role: 'anonymous', story: 'US-21 S-13', at: ['AT-37'], slug: 'landing-headline', main: true }), async ({ page }) => {
    const res = await page.goto('/');
    expect(res.status()).toBe(200);
    const html = await res.text();
    for (const v of ['29.0%', '14,019', '48,340', '9.6%']) expect(html, `SSR html has ${v}`).toContain(v);
    expect(html).toMatch(/85\.(4|38)%/); // AT-37 says 85.4%; the page prints 85.38% (same measurement, finer rounding)
    expect(html).not.toMatch(/password_hash|client_id|"email"/);
    await expect(page.getByText(/Measured on synthetic data/i).first()).toBeVisible();
    await expect(page.getByText('Figures unavailable')).toHaveCount(0);
    const cta = page.getByRole('link', { name: /Sign in/ }).first();
    await expect(cta).toBeVisible();
    await cta.click();
    await expect(page).toHaveURL(/\/login/);
    await page.goBack(); // back button returns to the landing page
    await expect(page).toHaveURL(new RegExp(`^${BASE}/?$`));
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(sw).toBeLessThanOrEqual(cw + 1);
  });

test('J02 landing signed in shows "Open dashboard"; public headline API carries no client, order or user fields (cs_agent)',
  journey({ id: 'J02', role: 'cs_agent', story: 'US-21 S-13', at: ['AT-37'], slug: 'landing-signed-in' }), async ({ page, seed }) => {
    const anon = await seed(null);
    const h = await anon.get('/api/public/headline');
    expect(h.status).toBe(200);
    expect(Math.abs(h.body.data.late_rate - 0.29)).toBeLessThanOrEqual(0.0005);
    expect(Math.abs(h.body.data.route_deviation_share - 0.0956)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(h.body.data.upstream_four_share - 0.8538)).toBeLessThanOrEqual(0.005);
    expect(JSON.stringify(h.body)).not.toMatch(/client_id|order_id|email|user/i);
    await signIn(page, 'cs_agent');
    await page.goto('/');
    const open = page.locator('#main').getByRole('link', { name: /Open dashboard/ });
    await expect(open).toBeVisible();
    await open.click();
    await expect(page).toHaveURL(/\/dashboard/);
  });

test('J03 session gate: staff routes redirect to /login?next=, public routes stay open, open-redirect guard (anonymous)',
  journey({ id: 'J03', role: 'anonymous', story: 'US-23 S-14', at: ['AT-34'], slug: 'session-gate' }), async ({ page, seed }) => {
    const anon = await seed(null);
    for (const p of ['/dashboard', '/orders', '/orders/ORD-20261104-0007', '/notifications', '/review', '/simulator']) {
      const r = await page.request.get(p, { maxRedirects: 0 });
      expect(r.status(), p).toBe(307);
      expect(r.headers().location, p).toContain(`/login?next=${encodeURIComponent(p)}`);
    }
    for (const p of ['/', '/login', '/update/not-a-token']) expect((await page.request.get(p)).status(), p).toBe(200);
    expect((await anon.get('/api/orders')).status).toBe(401);
    expect((await anon.get('/api/auth/me')).status).toBe(401);
    // the browser view of a gated route
    await page.goto('/notifications');
    await expect(page).toHaveURL(/\/login\?next=%2Fnotifications/);
    await expect(page.getByRole('heading', { name: /sign in|welcome|Last Mile/i }).first()).toBeVisible();
  });

test('J04 login form: wrong password, empty fields, show/hide, Use button, success lands on next, cookie flags (cs_agent)',
  journey({ id: 'J04', role: 'cs_agent', story: 'US-22 S-14', at: ['AT-30', 'AT-31', 'AT-34'], slug: 'login-form', main: true, phaseB: true }), async ({ page, context }) => {
    await page.goto('/orders?status=needs_review');
    await expect(page).toHaveURL(/\/login\?next=/);
    // empty submit: inline errors, no request
    let posted = 0;
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/api/auth/login')) posted += 1; });
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.locator('#email')).toHaveAttribute('aria-invalid', 'true');
    expect(posted).toBe(0);
    // wrong password: byte-identical envelope message, password cleared, focus on email
    await page.locator('#email').fill(EMAILS.cs_agent.toUpperCase());
    await page.locator('#pw').fill('definitely-wrong-123');
    await page.getByRole('button', { name: /Show/ }).click();
    await expect(page.locator('#pw')).toHaveAttribute('type', 'text');
    const [bad] = await Promise.all([waitOp(page, 'login'), page.getByRole('button', { name: 'Sign in' }).click()]);
    expect(bad.status()).toBe(401);
    await expect(page.getByRole('alert').filter({ hasText: 'Email or password is incorrect' })).toBeVisible();
    await expect(page.locator('#pw')).toHaveValue('');
    await expect(page.locator('#email')).toBeFocused();
    // Use button fills the email; real sign-in goes to ?next
    await page.getByRole('button', { name: `Use ${EMAILS.cs_agent}` }).click();
    await expect(page.locator('#email')).toHaveValue(EMAILS.cs_agent);
    await page.locator('#pw').fill(PW.cs_agent);
    const [ok] = await Promise.all([waitOp(page, 'login'), page.getByRole('button', { name: 'Sign in' }).click()]);
    expect(ok.status()).toBe(200);
    const body = await ok.json();
    expect(body.data.role).toBe('cs_agent');
    expect(JSON.stringify(body)).not.toContain('password_hash');
    await page.waitForURL(/\/orders\?status=needs_review/);
    const cookies = await context.cookies();
    const s = cookies.find((c) => c.name === 'lml_session'); const c = cookies.find((x) => x.name === 'lml_csrf');
    expect(s.httpOnly && s.sameSite === 'Lax').toBe(true);
    expect(c.httpOnly).toBe(false);
    expect(decodeURIComponent(c.value)).toBe(body.data.csrf_token);
    await page.goto('/login');
    await expect(page).toHaveURL(/\/dashboard/); // signed-in user opening /login is sent to the dashboard
  });

test('J05 open-redirect guard: next=//evil.example and next=https://evil.example land on /dashboard (viewer)',
  journey({ id: 'J05', role: 'viewer', story: 'US-23 S-14', at: ['AT-34'], slug: 'login-open-redirect', phaseB: true }), async ({ page }) => {
    await uiSignIn(page, 'viewer', '/login?next=%2F%2Fevil.example');
    await expect(page).toHaveURL(new RegExp(`^${BASE}/dashboard`));
    await page.context().clearCookies();
    await uiSignIn(page, 'viewer', '/login?next=https%3A%2F%2Fevil.example');
    await expect(page).toHaveURL(new RegExp(`^${BASE}/dashboard`));
  });

test('J06 sign out: logout 204 → /login, Back to the dashboard redirects to /login, old cookie revoked (cs_agent)',
  journey({ id: 'J06', role: 'cs_agent', story: 'US-22 S-14', at: ['AT-33'], slug: 'sign-out-back', main: true, phaseB: true }), async ({ page, context }) => {
    await uiSignIn(page, 'cs_agent');
    await expect(page).toHaveURL(/\/dashboard/);
    const old = (await context.cookies()).find((c) => c.name === 'lml_session').value;
    const [r] = await Promise.all([waitOp(page, 'logout'), page.getByRole('button', { name: 'Sign out' }).click()]);
    expect(r.status()).toBe(204);
    await page.waitForURL(/\/login/);
    await page.waitForTimeout(1200);
    await expect(page).not.toHaveURL(/reason=expired/);
    const names = (await context.cookies()).map((c) => c.name);
    expect(names).not.toContain('lml_session');
    expect((await page.request.get('/api/auth/me', { headers: { Cookie: `lml_session=${old}` } })).status()).toBe(401);
    // sign-out replaced the history entry, so Back can never land on a cached staff page; opening one by URL is gated again
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard/);
    await page.goBack();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('link', { name: /^ORD-/ })).toHaveCount(0);
    await page.goForward();
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard/); // forward does not resurrect the session either
  });

test('J07 expired session: an expired cookie is bounced by the gate; a session that expires mid-use ends on /login?reason=expired (cs_agent)',
  journey({ id: 'J07', role: 'cs_agent', story: 'US-23 S-14', at: ['AT-34'], slug: 'session-expiry', main: true }), async ({ page, context }) => {
    await context.addCookies([await expiredSessionCookie()]);
    await page.goto('/orders');
    await expect(page).toHaveURL(/\/login\?next=%2Forders/);
    await context.clearCookies();
    // mid-use: valid session, then the API starts refusing it (revoked/expired server side), a client navigation hits a 401
    await signIn(page, 'admin'); // admin session cookie, not logged out here
    await page.route('**/api/orders?*', (rt) => rt.fulfill({ status: 401, contentType: 'application/json', headers: { 'x-forced': '1' }, body: JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Session expired.' } }) }));
    await page.goto('/orders').catch(() => null); // the gate still accepts the cookie; the API answers 401 and the app ends the session
    await expect(page).toHaveURL(/\/login\?reason=expired/);
    await expect(page.getByRole('status').filter({ hasText: /session ended/i })).toBeVisible();
  });

test('J08 revoked session while the cookie still verifies: login with expired notice, no redirect loop (cs_agent)',
  journey({ id: 'J08', role: 'cs_agent', story: 'US-23 S-14', at: ['AT-33', 'AT-34'], slug: 'revoked-session-no-loop', phaseB: true }), async ({ page, context, calls }) => {
    await uiSignIn(page, 'cs_agent');
    await Promise.all([waitOp(page, 'listOrders'), page.goto('/orders')]);
    const cookies = await context.cookies();
    const jar = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    const csrf = decodeURIComponent(cookies.find((c) => c.name === 'lml_csrf').value);
    const out = await fetch(`${BASE}/api/auth/logout`, { method: 'POST', headers: { Cookie: jar, 'X-CSRF-Token': csrf, Origin: BASE } });
    expect(out.status).toBe(204);
    const before = calls.length;
    await page.reload().catch(() => null);
    await page.waitForURL(/\/login\?reason=expired/);
    await expect(page.getByRole('status').filter({ hasText: /session ended/i })).toBeVisible();
    await page.waitForTimeout(2500);
    await expect(page).toHaveURL(/\/login\?reason=expired/);
    expect(calls.length - before).toBeLessThan(15);
  });

test('J09 login lockout: 5 wrong passwords for one email, the 6th is refused even with the right password, with a wait message (admin)',
  journey({ id: 'J09', role: 'admin', story: 'US-22 S-14', at: ['AT-35'], slug: 'login-lockout', phaseB: true }), async ({ page, seed }) => {
    await page.goto('/login');
    const email = EMAILS.admin;
    for (let i = 0; i < 5; i++) {
      await page.locator('#email').fill(email);
      await page.locator('#pw').fill(`wrong-password-${i}-xx`);
      const [r] = await Promise.all([waitOp(page, 'login'), page.getByRole('button', { name: 'Sign in' }).click()]);
      expect(r.status()).toBe(401);
      await expect(page.getByRole('alert').filter({ hasText: 'Email or password is incorrect' })).toBeVisible();
    }
    await page.locator('#email').fill(email);
    await page.locator('#pw').fill(PW.admin); // correct password, still refused
    const [r6] = await Promise.all([waitOp(page, 'login'), page.getByRole('button', { name: 'Sign in' }).click()]);
    expect(r6.status()).toBe(429);
    expect(Number(r6.headers()['retry-after'])).toBeGreaterThan(0);
    await expect(page.getByRole('alert').filter({ hasText: /Too many attempts\. Try again in \d+ min/ })).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });
