// Lighthouse (navigation mode) on the main public and staff screens, driving a Playwright Chromium so the staff
// screens can be reached after a mock sign-in. Run against a mock-mode production build on :3100.
//   node tests/e2e/lighthouse.mjs [baseUrl] [outJson]
// Public pages: mobile emulation (Lighthouse default). Staff pages: desktop preset (staff UI is desktop first).
import fs from 'node:fs';
import { chromium } from 'playwright';
import lighthouse, { desktopConfig } from 'lighthouse';

const BASE = (process.argv[2] ?? 'http://localhost:3100').replace(/\/$/, '');
const OUT = process.argv[3] ?? 'tests/e2e/lighthouse-results.json';
const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).replaceAll('-', '');
const PORT = 9333;
const PAGES = [
  ['/', 'S-13 landing', 'mobile'], ['/login', 'S-14 login', 'mobile'], [`/update/mock.valid.ORD-${ymd}-0142`, 'S-12 update', 'mobile'],
  ['/dashboard', 'S-01 dashboard', 'desktop'], ['/orders', 'S-02 orders', 'desktop'], ['/orders/new', 'S-03 new order', 'desktop'],
  [`/orders/ORD-${ymd}-0007`, 'S-04 order detail', 'desktop'], ['/review', 'S-05 review', 'desktop'], ['/notifications', 'S-06 approvals', 'desktop'],
  ['/simulator?preset=4', 'S-07 simulator', 'desktop'],
];
const browser = await chromium.launch({ args: [`--remote-debugging-port=${PORT}`, '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext();
const p = await ctx.newPage();
await p.goto(`${BASE}/login`);
await p.fill('#email', 'cs@lastmilelabs.example');
await p.fill('#pw', 'mock-password-123');
await p.click('button[type=submit]');
await p.waitForURL(/dashboard/);
const rows = [];
for (const [url, name, form] of PAGES) {
  const r = await lighthouse(`${BASE}${url}`, { port: PORT, output: 'json', logLevel: 'error', disableStorageReset: true, onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'] }, form === 'desktop' ? desktopConfig : undefined);
  const c = r.lhr.categories;
  const a = r.lhr.audits;
  const row = {
    name, url, form, performance: Math.round(c.performance.score * 100), accessibility: Math.round(c.accessibility.score * 100),
    best_practices: Math.round(c['best-practices'].score * 100), seo: Math.round(c.seo.score * 100),
    lcp_ms: Math.round(a['largest-contentful-paint'].numericValue), cls: Number(a['cumulative-layout-shift'].numericValue.toFixed(3)), tbt_ms: Math.round(a['total-blocking-time'].numericValue),
    failed_a11y: Object.values(a).filter((x) => x.score !== null && x.score < 1 && c.accessibility.auditRefs.some((ref) => ref.id === x.id)).map((x) => x.id),
  };
  rows.push(row);
  console.log(`${name.padEnd(20)} ${form.padEnd(7)} perf ${row.performance} a11y ${row.accessibility} bp ${row.best_practices} seo ${row.seo}  LCP ${row.lcp_ms}ms CLS ${row.cls} TBT ${row.tbt_ms}ms ${row.failed_a11y.join(',')}`);
}
await browser.close();
fs.writeFileSync(OUT, JSON.stringify({ base: BASE, at: new Date().toISOString(), rows }, null, 2));
