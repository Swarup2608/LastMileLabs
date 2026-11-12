// Renders the S-13 hero fallback stills (public/hero/india-network-{light,dark}.avif) from the real R3F scene
// (handoff §5 S-13 "Fallbacks"), so the no-WebGL / < 640 px still always matches the live scene and the official
// boundary. It opens the running app with prefers-reduced-motion (one static, finished frame with the callout in
// its bad-lane state), hides the HTML copy, caption, callout and scrim (no API figure is baked into the image), screenshots the hero band and encodes AVIF.
//   NEXT_PUBLIC_USE_MOCKS=true npx next start --port 3100   (or any build that serves /)
//   npm run gen:hero-still -- [baseUrl=http://localhost:3100]
// sharp comes with Next.js (its optional image dependency); Chromium renders WebGL through SwiftShader.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = (process.argv[2] ?? 'http://localhost:3100').replace(/\/$/, '');
const OUT = path.join(here, '..', 'public', 'hero');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
try {
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.addInitScript((t) => localStorage.setItem('lml-theme', t), theme);
    await page.goto(`${BASE}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__heroReady === true && document.querySelector('.stage')?.getAttribute('data-mode') === '3d', null, { timeout: 60_000 });
    // Wait for the headline (it feeds the callout text) and a few demand frames.
    await page.waitForSelector('.facts4 .big:not(:has(.skel))', { timeout: 20_000 });
    await page.waitForTimeout(1500);
    await page.addStyleTag({ content: '.hero-inner, .net-cap, .tip, .callout { visibility: hidden !important; } .hero-band::before { display: none !important; }' });
    await page.waitForTimeout(300);
    const png = await page.locator('.hero-band').screenshot({ animations: 'disabled' });
    const file = path.join(OUT, `india-network-${theme}.avif`);
    await sharp(png).avif({ quality: 55, effort: 6 }).toFile(file);
    console.log(`render-hero-still: ${path.relative(path.join(here, '..'), file)} ${(fs.statSync(file).size / 1024).toFixed(1)} KB`);
    await ctx.close();
  }
} finally {
  await browser.close();
}
