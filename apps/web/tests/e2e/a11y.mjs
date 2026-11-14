// axe-core (real layout, so colour-contrast and target-size are checked) on every screen at 1440 and 375, light and
// dark, against a mock-mode production build:
//   NEXT_PUBLIC_USE_MOCKS=true npm run build && NEXT_PUBLIC_USE_MOCKS=true npx next start --port 3100
//   node tests/e2e/a11y.mjs [baseUrl] [outJson]
// Tags: wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice. Exit 1 on any serious/critical violation.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const axeSrc = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const BASE = (process.argv[2] ?? 'http://localhost:3100').replace(/\/$/, '');
const OUT = path.resolve(process.argv[3] ?? 'tests/e2e/axe-results.json');
const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).replaceAll('-', '');
const ORD = (n) => `ORD-${ymd}-${String(n).padStart(4, '0')}`;

const PUBLIC = [['/', 's13'], ['/login', 's14'], [`/update/mock.valid.${ORD(142)}`, 's12'], ['/update/mock.expired.x', 's12-expired'], ['/this-page-does-not-exist', '404']];
const STAFF = [['/dashboard', 's01'], ['/orders', 's02'], ['/orders/new', 's03'], [`/orders/${ORD(7)}`, 's04-split'], [`/orders/${ORD(142)}`, 's04-review'],
  ['/review', 's05'], ['/notifications', 's06'], ['/simulator?preset=4', 's07'], ['/clients', 's08'], ['/integrity', 's09'], ['/rules', 's10'], ['/inbox', 's11']];
const SIZES = { 1440: { width: 1440, height: 900 }, 375: { width: 375, height: 812 } };
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
const results = [];
for (const theme of ['light', 'dark']) {
  for (const [w, viewport] of Object.entries(SIZES)) {
    const ctx = await browser.newContext({ viewport, locale: 'en-IN', timezoneId: 'Asia/Kolkata', reducedMotion: 'reduce' });
    await ctx.addInitScript((t) => { try { localStorage.setItem('lml-theme', t); sessionStorage.setItem('lml-degraded-toast', '1'); } catch {} }, theme);
    const lp = await ctx.newPage();
    await lp.goto(`${BASE}/login`);
    await lp.fill('#email', 'cs@lastmilelabs.example');
    await lp.fill('#pw', 'mock-password-123');
    await lp.click('button[type=submit]');
    await lp.waitForURL(/dashboard/);
    await lp.close();
    for (const [url, id] of [...PUBLIC, ...STAFF]) {
      const page = await ctx.newPage();
      await page.goto(`${BASE}${url}`, { waitUntil: 'load' });
      await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
      await page.waitForTimeout(900);
      await page.evaluate(axeSrc);
      const r = await page.evaluate((tags) => window.axe.run(document, { runOnly: { type: 'tag', values: tags } }), TAGS);
      results.push({
        screen: id, url, width: Number(w), theme, passes: r.passes.length,
        violations: r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, sample: v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} :: ${(n.failureSummary ?? '').split('\n').slice(1, 3).join(' ')}`) })),
      });
      const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      console.log(`${theme} ${w} ${id.padEnd(12)} violations=${r.violations.length} serious/critical=${bad.length}${bad.length ? ' ' + bad.map((b) => b.id).join(',') : ''}`);
      await page.close();
    }
    await ctx.close();
  }
}
await browser.close();
fs.writeFileSync(OUT, JSON.stringify({ base: BASE, at: new Date().toISOString(), results }, null, 2));
const sc = results.flatMap((r) => r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'));
console.log(`\n${results.length} scans, ${sc.length} serious/critical violations`);
process.exit(sc.length ? 1 : 0);
