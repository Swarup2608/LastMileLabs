// Captures every screen (S-01..S-14) at desktop (1440) and mobile (375), plus the key loading / empty / error /
// variant states, against a running mock-mode build:
//   NEXT_PUBLIC_USE_MOCKS=true npm run build && NEXT_PUBLIC_USE_MOCKS=true npx next start --port 3100
//   node scripts/capture-screens.mjs [baseUrl=http://localhost:3100] [outDir=../../.forge/reports/frontend-screens]
// Mock state injection uses the localStorage flags documented in mocks/fetch.ts. Also reports console errors and
// horizontal overflow per capture (written to <outDir>/index.json).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = (process.argv[2] ?? 'http://localhost:3100').replace(/\/$/, '');
const OUT = path.resolve(process.argv[3] ?? path.join(here, '..', '..', '..', '.forge', 'reports', 'frontend-screens'));
fs.mkdirSync(OUT, { recursive: true });

const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).replaceAll('-', '');
const ORD = (n) => `ORD-${ymd}-${String(n).padStart(4, '0')}`;
const FLAGSHIP = ORD(7); // split, HIGH, carrier D kept as requested (prototype S-04)
const REVIEW = ORD(142); // needs_review, fix request due soon
const PASSWORD = 'mock-password-123'; // mock login accepts any 12+ character password

const SIZES = { desktop: { width: 1440, height: 900 }, mobile: { width: 375, height: 812 } };

/** [file, path, options] — options: sizes, flags (localStorage), wait (selector), login role, before(page). */
const SHOTS = [
  ['s13-landing', '/', { public: true, wait: '.facts4 .big:not(:has(.skel))', hero: true }],
  ['s13-landing-reduced-motion', '/', { public: true, sizes: ['desktop'], reducedMotion: true, hero: true }],
  ['s13-landing-error', '/', { public: true, sizes: ['desktop'], flags: { 'lml-mock-fail': '^/api/public/headline$' }, wait: '[role=alert]', clientOnly: true }],
  ['s14-login', '/login', { public: true }],
  ['s14-login-error', '/login', { public: true, sizes: ['desktop'], before: async (p) => {
    await p.fill('#email', 'cs@lastmilelabs.example');
    await p.fill('#pw', 'short');
    await p.click('button[type=submit]');
    await p.waitForSelector('[role=alert]');
  } }],
  ['s14-login-expired', '/login?reason=expired', { public: true, sizes: ['desktop'] }],
  ['s12-update', `/update/mock.valid.${REVIEW}`, { public: true, wait: 'form' }],
  ['s12-update-expired', '/update/mock.expired.x', { public: true, sizes: ['mobile'], wait: 'h1' }],
  ['s12-update-used', '/update/mock.used.x', { public: true, sizes: ['mobile'], wait: 'h1' }],
  ['s01-dashboard', '/dashboard', { wait: 'table.data tbody tr.clickable' }],
  ['s01-dashboard-dark', '/dashboard', { sizes: ['desktop'], dark: true, wait: 'table.data tbody tr.clickable' }],
  ['s01-dashboard-loading', '/dashboard', { sizes: ['desktop'], flags: { 'lml-mock-slow': '^/api/(insights|orders|simulate)' }, settle: 600 }],
  ['s01-dashboard-empty', '/dashboard', { sizes: ['desktop'], flags: { 'lml-mock-empty': '^/api/orders$' } }],
  ['s01-dashboard-error', '/dashboard', { sizes: ['desktop'], flags: { 'lml-mock-fail': '^/api/orders$' }, wait: '[role=alert]' }],
  ['s01-dashboard-llm-enabled', '/dashboard', { sizes: ['desktop'], flags: { 'lml-mock-llm': 'enabled' }, wait: 'table.data tbody tr.clickable' }],
  ['s02-orders', '/orders', { wait: 'table.data tbody tr.clickable' }],
  ['s02-orders-search', `/orders?q=${encodeURIComponent('Kolkata')}`, { sizes: ['desktop'], wait: 'table.data tbody tr.clickable' }],
  ['s02-orders-empty-filter', '/orders?q=zzzz-no-match', { sizes: ['desktop'], wait: '.state' }],
  ['s03-new-order', '/orders/new', { wait: 'textarea' }],
  ['s03-new-order-submitted', '/orders/new', { wait: 'textarea', before: async (p) => {
    const combo = p.getByRole('combobox');
    await combo.fill('C263');
    await p.waitForSelector('[role=option][id*=C263]');
    await combo.press('Enter');
    await p.getByRole('button', { name: 'Paste sample email' }).click();
    await p.getByRole('button', { name: 'Parse and score' }).click();
    await p.waitForSelector('a[href^="/orders/ORD-"]', { timeout: 20_000 });
  } }],
  ['s03-new-order-structured', '/orders/new?tab=structured', { sizes: ['desktop'], before: async (p) => { await p.getByRole('tab', { name: /structured/i }).click(); } }],
  ['s04-order-detail', `/orders/${FLAGSHIP}`, { wait: '.verdict h2' }],
  ['s04-order-detail-dark', `/orders/${FLAGSHIP}`, { sizes: ['desktop'], dark: true, wait: '.verdict h2' }],
  ['s04-order-detail-needs-review', `/orders/${REVIEW}`, { wait: '.verdict h2' }],
  ['s04-order-detail-loading', `/orders/${FLAGSHIP}`, { sizes: ['desktop'], flags: { 'lml-mock-slow': '^/api/orders/' }, settle: 600 }],
  ['s04-order-detail-not-found', '/orders/ORD-20990101-0001', { sizes: ['desktop'], wait: '.state' }],
  ['s05-review', '/review', { wait: 'table' }],
  ['s05-review-empty', '/review', { sizes: ['desktop'], flags: { 'lml-mock-empty': '^/api/orders$' }, wait: '.state' }],
  ['s06-approvals', '/notifications', { wait: '.letter, .state' }],
  ['s06-approvals-dark', '/notifications', { sizes: ['desktop'], dark: true, wait: '.letter, .state' }],
  ['s06-approvals-viewer', '/notifications', { sizes: ['desktop'], role: 'viewer', wait: '.letter, .state' }],
  ['s06-approvals-empty', '/notifications', { sizes: ['desktop'], flags: { 'lml-mock-empty': '^/api/notifications' }, wait: '.state' }],
  ['s06-approve-dialog', '/notifications', { sizes: ['desktop'], wait: '.letter', before: async (p) => {
    await p.locator('button.seal').first().click();
    await p.waitForSelector('[role=dialog]');
  } }],
  ['s07-simulator', '/simulator?preset=4', { wait: '.compare' }],
  ['s08-clients', '/clients', { wait: '.stack-bar' }],
  ['s08-clients-dark', '/clients', { sizes: ['desktop'], dark: true, wait: '.stack-bar' }],
  ['s09-integrity', '/integrity', { wait: '.claim' }],
  ['s10-rules', '/rules', { wait: 'table.data' }],
  ['s11-inbox', '/inbox', { wait: 'textarea' }],
  ['s11-inbox-matched', '/inbox', { sizes: ['desktop'], wait: 'textarea', before: async (p) => {
    await p.fill('#ib-subject', `Re: ${REVIEW} address`);
    await p.fill('#ib-body', 'Pincode 560038, call 9845012345 at the gate.');
    await p.getByRole('button', { name: /send reply/i }).click();
    await p.waitForSelector('[role=status], [role=alert]');
  } }],
  ['not-found', '/this-page-does-not-exist', { sizes: ['desktop'] }],
];

const emails = { viewer: 'viewer@lastmilelabs.example', cs_agent: 'cs@lastmilelabs.example', admin: 'admin@lastmilelabs.example' };

async function login(ctx, role) {
  const p = await ctx.newPage();
  await p.goto(`${BASE}/login`);
  await p.fill('#email', emails[role]);
  await p.fill('#pw', PASSWORD);
  await p.click('button[type=submit]');
  await p.waitForURL(/\/dashboard/, { timeout: 20_000 });
  await p.close();
}

const results = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
try {
  const contexts = new Map();
  const ctxFor = async (key, size, o) => {
    const k = `${key}|${size}|${o.role ?? 'cs_agent'}|${o.reducedMotion ? 'rm' : ''}|${o.dark ? 'dark' : ''}`;
    if (contexts.has(k)) return contexts.get(k);
    const ctx = await browser.newContext({
      viewport: SIZES[size], deviceScaleFactor: 1, reducedMotion: o.reducedMotion ? 'reduce' : 'no-preference', locale: 'en-IN', timezoneId: 'Asia/Kolkata',
    });
    if (!o.public || o.role) await login(ctx, o.role ?? 'cs_agent');
    contexts.set(k, ctx);
    return ctx;
  };
  for (const [name, url, o] of SHOTS) {
    if (only && !only.test(name)) continue;
    for (const size of o.sizes ?? ['desktop', 'mobile']) {
      const ctx = await ctxFor(o.public ? 'pub' : 'staff', size, o);
      const page = await ctx.newPage();
      const errors = [];
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      page.on('response', (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url().replace(BASE, '')}`));
      page.on('pageerror', (e) => errors.push(String(e)));
      // Flags and theme are set before any app script runs, and cleared for the next capture.
      await page.addInitScript(({ flags, dark }) => {
        for (const k of ['lml-mock-fail', 'lml-mock-empty', 'lml-mock-slow', 'lml-mock-llm', 'lml-theme']) localStorage.removeItem(k);
        for (const [k, v] of Object.entries(flags)) localStorage.setItem(k, v);
        if (dark) localStorage.setItem('lml-theme', 'dark');
        sessionStorage.setItem('lml-degraded-toast', '1');
      }, { flags: o.flags ?? {}, dark: !!o.dark });
      await page.goto(`${BASE}${url}`, { waitUntil: 'load' });
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      if (o.clientOnly) await page.reload({ waitUntil: 'load' });
      if (o.wait) await page.waitForSelector(o.wait, { timeout: 20_000 }).catch(() => errors.push(`timeout waiting for ${o.wait}`));
      if (o.before) await o.before(page);
      if (o.hero) {
        await page.waitForFunction(() => document.querySelector('.stage')?.getAttribute('data-mode') === 'still' || window.__heroReady === true, null, { timeout: 30_000 }).catch(() => errors.push('hero not ready'));
        await page.waitForTimeout(o.reducedMotion ? 800 : 4200);
      }
      await page.waitForTimeout(o.settle ?? 450);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      const file = `${name}-${size === 'desktop' ? 1440 : 375}.png`;
      await page.screenshot({ path: path.join(OUT, file), fullPage: true, animations: o.hero ? 'allow' : 'disabled' });
      results.push({ file, url, overflow_px: overflow, console_errors: errors });
      console.log(`${file}  overflow=${overflow}px  errors=${errors.length}${errors.length ? ` ${errors[0].slice(0, 140)}` : ''}`);
      await page.close();
    }
  }
} finally {
  await browser.close();
}
fs.writeFileSync(path.join(OUT, 'index.json'), `${JSON.stringify({ base: BASE, captured_at: new Date().toISOString(), shots: results }, null, 2)}\n`);
