// After `npx playwright test -c tests/e2e/integration/playwright.config.mjs`: copies each test's video to
// .forge/reports/integration/videos/<slug>.webm (slug = the test's `video` annotation, e.g. S-02-orders-search-paging),
// writes videos/index.html (captioned list, plays in a browser) and prints the markdown table for integration.md.
// Usage: node tests/e2e/integration/collect-videos.mjs
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT } from './contract.mjs';

const OUT = join(ROOT, '.forge', 'reports', 'integration');
const VIDEOS = join(OUT, 'videos');
const results = JSON.parse(readFileSync(join(OUT, 'results.json'), 'utf8'));
mkdirSync(VIDEOS, { recursive: true });

const specs = [];
const walk = (s) => { for (const x of s.suites ?? []) walk(x); for (const sp of s.specs ?? []) specs.push(sp); };
for (const s of results.suites) walk(s);

const rows = [];
for (const sp of specs) {
  const t = sp.tests[0];
  const r = t.results.at(-1);
  const slug = t.annotations.find((a) => a.type === 'video')?.description ?? sp.title.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 50);
  const vid = r?.attachments.find((a) => a.name === 'video' && a.path);
  let dest = null;
  if (vid && existsSync(vid.path)) { dest = join(VIDEOS, `${slug}.webm`); copyFileSync(vid.path, dest); }
  const roles = (/\(([^)]+)\)\s*$/.exec(sp.title)?.[1] ?? '').replace(/ \+ /g, ', ');
  const what = sp.title.replace(/\s*\([^)]*\)\s*$/, '');
  rows.push({ title: sp.title, what, roles, status: r?.status ?? 'not run', ms: r?.duration ?? 0, video: dest ? relative(join(ROOT, '.forge', 'reports'), dest) : null, file: dest ? `${slug}.webm` : null, error: r?.error?.message?.split('\n')[0] ?? '' });
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const passed = rows.filter((x) => x.status === 'passed').length;
writeFileSync(join(VIDEOS, 'index.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Stage 8 integration journeys (video)</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:24px auto;max-width:1100px;padding:0 16px;color:#1b1b1b}
h1{font-size:22px}figure{margin:0 0 32px;border-top:1px solid #ddd;padding-top:16px}figcaption{margin-bottom:8px}
.ok{color:#11632f;font-weight:600}.bad{color:#a11;font-weight:600}video{width:100%;max-width:1000px;background:#000}
code{font-size:13px}</style></head><body>
<h1>Stage 8 integration journeys, real backend (mocks off)</h1>
<p>${passed}/${rows.length} passed. Web http://localhost:3100 → API http://localhost:4100, contract 1.2.0. One journey per video; every API call in each journey was validated against openapi.yaml.</p>
${rows.map((x) => `<figure><figcaption><span class="${x.status === 'passed' ? 'ok' : 'bad'}">${x.status.toUpperCase()}</span> · <b>${esc(x.what)}</b> · roles: ${esc(x.roles)} · ${(x.ms / 1000).toFixed(1)} s${x.error ? `<br><code>${esc(x.error.slice(0, 300))}</code>` : ''}</figcaption>
${x.file ? `<video controls preload="metadata" src="${esc(x.file)}"></video>` : '<p>No video recorded.</p>'}</figure>`).join('\n')}
</body></html>
`);

console.log(`| Test | Roles | What it verifies | Result | Video |\n|---|---|---|---|---|`);
for (const x of rows) console.log(`| ${x.title.split(' ')[0]} | ${x.roles} | ${x.what.replace(/\|/g, '\\|')} | ${x.status === 'passed' ? 'pass' : `**${x.status}**`} | ${x.video ? `\`${x.video}\`` : '—'} |`);
console.log(`\n${passed}/${rows.length} passed; videos in ${relative(ROOT, VIDEOS)}`);
