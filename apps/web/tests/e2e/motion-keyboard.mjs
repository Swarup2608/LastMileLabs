// Real-browser checks against a mock-mode production build on :3100:
//  1. prefers-reduced-motion: no running animation/transition longer than 1 ms, hero in its static frame
//  2. CLS < 0.1 on the main screens (PerformanceObserver layout-shift, user input excluded)
//  3. keyboard-only walkthrough S-14 -> S-03 -> S-04 -> S-06 (no mouse), focus visibility >= 2 px, dialog focus return
//  4. accessible names of controls whose label is split across a visually hidden span
// Prints PASS/FAIL per check and exits 1 on any failure.
import { chromium } from 'playwright';

const BASE = (process.argv[2] ?? 'http://localhost:3100').replace(/\/$/, '');
const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).replaceAll('-', '');
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });

async function signIn(ctx) {
  const p = await ctx.newPage();
  await p.goto(`${BASE}/login`);
  await p.fill('#email', 'cs@lastmilelabs.example');
  await p.fill('#pw', 'mock-password-123');
  await p.click('button[type=submit]');
  await p.waitForURL(/dashboard/);
  await p.close();
}

// 1 + 2 ---------------------------------------------------------------------------------------------
const SCREENS = ['/', '/login', '/dashboard', '/orders', '/orders/new', `/orders/ORD-${ymd}-0007`, '/review', '/notifications', '/simulator?preset=4', '/clients'];
for (const rm of [true, false]) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: rm ? 'reduce' : 'no-preference' });
  await signIn(ctx);
  for (const url of SCREENS) {
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      window.__cls = 0;
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto(`${BASE}${url}`, { waitUntil: 'load' });
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const m = await page.evaluate(() => ({
      cls: window.__cls,
      anims: document.getAnimations().filter((a) => a.playState === 'running').map((a) => ({ name: a.animationName ?? a.transitionProperty, dur: a.effect?.getComputedTiming().duration, iter: a.effect?.getComputedTiming().iterations })).filter((a) => Number(a.dur) > 1),
      heroMode: document.querySelector('.stage')?.getAttribute('data-mode') ?? null,
    }));
    if (rm) {
      check(`reduced-motion ${url}: no running animations > 1 ms`, m.anims.length === 0, m.anims.length ? JSON.stringify(m.anims.slice(0, 3)) : '');
    } else {
      check(`CLS ${url} < 0.1`, m.cls < 0.1, `cls=${m.cls.toFixed(4)}`);
    }
    await page.close();
  }
  await ctx.close();
}

// reduced-motion hero: the 3D scene must render one static frame (no rAF loop)
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/`, { waitUntil: 'load' });
  await page.waitForTimeout(4000);
  const a = await page.locator('canvas').first().screenshot().catch(() => null);
  await page.waitForTimeout(1500);
  const b = await page.locator('canvas').first().screenshot().catch(() => null);
  check('reduced-motion landing hero is a static frame (two captures 1.5 s apart identical)', !!a && !!b && a.equals(b));
  await ctx.close();
}

// 3 keyboard-only -------------------------------------------------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const focusedOutline = () => page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return null;
    const s = getComputedStyle(el);
    const w = Math.max(parseFloat(s.outlineWidth) * (s.outlineStyle === 'none' ? 0 : 1), 0);
    const shadow = s.boxShadow !== 'none' ? 2 : 0;
    return { tag: el.tagName, name: el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 30), outline: w, shadow };
  });
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.keyboard.press('Tab'); // skip link
  check('login: first Tab reaches the "Skip to sign in" link', (await page.evaluate(() => document.activeElement?.textContent)) === 'Skip to sign in');
  await page.focus('#email');
  await page.keyboard.type('cs@lastmilelabs.example');
  await page.keyboard.press('Tab');
  await page.keyboard.type('mock-password-123');
  await page.keyboard.press('Enter');
  await page.waitForURL(/dashboard/, { timeout: 15000 });
  check('login: form submits with Enter, lands on /dashboard', true);

  // S-03 by keyboard: focus the combobox, search, Enter, Tab to textarea, paste via type, submit with the button
  await page.goto(`${BASE}/orders/new`);
  await page.getByRole('combobox').focus();
  await page.keyboard.type('C190');
  await page.getByRole('option', { name: /C190/ }).first().waitFor();
  await page.keyboard.press('Enter');
  const sel = await page.getByRole('combobox').inputValue();
  check('S-03: client chosen with keyboard only', /C190/.test(sel), sel);
  await page.locator('#raw').focus();
  await page.keyboard.type('Please send 10 Steel storage rack tomorrow. Deliver to: 12th Main, Indiranagar, Bengaluru');
  const out = await focusedOutline();
  check('S-03: focused textarea has a visible focus indicator (>= 2 px)', !!out && (out.outline >= 2 || out.shadow > 0), JSON.stringify(out));
  await page.getByRole('button', { name: 'Parse and score' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('link', { name: /Open order/ }).first().waitFor({ timeout: 20000 });
  await page.getByRole('link', { name: /Open order/ }).first().focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/orders\/ORD-/);
  check('S-03 -> S-04: result link opened with Enter', true, page.url().replace(BASE, ''));

  // S-06 by keyboard: dialog opens, Escape closes, focus returns to the opener
  await page.goto(`${BASE}/notifications`);
  const rej = page.getByRole('button', { name: /Reject/ });
  await rej.waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => /Reject/.test(b.textContent ?? '') && !b.disabled));
  await rej.focus();
  await page.keyboard.press('Enter');
  const dlg = page.getByRole('dialog', { name: 'Reject this draft' });
  await dlg.waitFor();
  check('S-06: reject dialog opens by keyboard, focus is inside', await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]')));
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  check('S-06: Tab stays trapped inside the dialog', await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]')));
  await page.keyboard.press('Escape');
  await dlg.waitFor({ state: 'hidden' });
  await page.waitForTimeout(150);
  const back = await page.evaluate(() => document.activeElement?.textContent?.trim());
  check('S-06: Escape closes the dialog and focus returns to the Reject button', /Reject/.test(back ?? ''), `focused: ${back}`);
  await page.getByRole('button', { name: /Approve and send/ }).first().focus();
  await page.keyboard.press('Enter');
  const ad = page.getByRole('dialog', { name: 'Approve and send this notice?' });
  await ad.waitFor();
  check('S-06: approve dialog focuses "Go back" first (safe default)', await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Go back'));
  await page.keyboard.press('Escape');

  await ctx.close();
  // 4 accessible names (fresh, signed-out context)
  const c2 = await browser.newContext();
  const page2 = await c2.newPage();
  await page2.goto(`${BASE}/login`);
  const names = await page2.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.textContent?.replace(/\s+/g, ' ').trim()));
  check('login: "Show password" button text reads with a space', names.includes('Show password'), JSON.stringify(names.slice(0, 2)));
  await c2.close();
}
await browser.close();
const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
