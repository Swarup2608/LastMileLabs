// Visual regression: pixel-diffs a fresh capture of every screen/state (scripts/capture-screens.mjs, 1440 and 375)
// against the baseline PNGs in tests/visual/baseline. Usage (mock-mode production build on :3100):
//   node tests/visual/compare.mjs [baseUrl] [--update]      --update replaces the baseline with the new capture
//   BASELINE=<dir> node tests/visual/compare.mjs            compare against another directory (e.g. the stage-6 screenshots)
// A screen drifts when more than MAX_DIFF (default 1.5%) of its pixels differ, or its page height changes by more than
// 24 px. Diff images for drifted screens go to tests/visual/diff/. The clock, countdowns and the 3D hero are live, so
// a small tolerance is expected.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const update = args.includes('--update');
const base = args.find((a) => a.startsWith('http')) ?? 'http://localhost:3100';
const BASELINE = path.resolve(process.env.BASELINE ?? path.join(here, 'baseline'));
const DIFF = path.join(here, 'diff');
const MAX_DIFF = Number(process.env.MAX_DIFF ?? 0.015);
const cur = fs.mkdtempSync(path.join(os.tmpdir(), 'lml-visual-'));

execFileSync('node', [path.join(here, '..', '..', 'scripts', 'capture-screens.mjs'), base, cur], { stdio: 'inherit', env: process.env });
if (update) {
  fs.rmSync(BASELINE, { recursive: true, force: true });
  fs.mkdirSync(BASELINE, { recursive: true });
  for (const f of fs.readdirSync(cur).filter((f) => f.endsWith('.png'))) fs.copyFileSync(path.join(cur, f), path.join(BASELINE, f));
  console.log(`baseline updated: ${fs.readdirSync(BASELINE).length} images`);
  process.exit(0);
}
fs.rmSync(DIFF, { recursive: true, force: true });
fs.mkdirSync(DIFF, { recursive: true });
const rows = [];
for (const f of fs.readdirSync(cur).filter((f) => f.endsWith('.png')).sort()) {
  const bp = path.join(BASELINE, f);
  if (!fs.existsSync(bp)) { rows.push({ file: f, status: 'NEW', ratio: null }); continue; }
  const a = PNG.sync.read(fs.readFileSync(bp));
  const b = PNG.sync.read(fs.readFileSync(path.join(cur, f)));
  if (a.width !== b.width) { rows.push({ file: f, status: 'DRIFT', ratio: 1, note: `width ${a.width}->${b.width}` }); continue; }
  const h = Math.min(a.height, b.height);
  const dh = Math.abs(a.height - b.height);
  const out = new PNG({ width: a.width, height: h });
  const crop = (p) => (p.height === h ? p.data : p.data.subarray(0, a.width * h * 4));
  const n = pixelmatch(crop(a), crop(b), out.data, a.width, h, { threshold: 0.1 });
  const ratio = n / (a.width * h);
  const drift = ratio > MAX_DIFF || dh > 24;
  if (drift) fs.writeFileSync(path.join(DIFF, f), PNG.sync.write(out));
  rows.push({ file: f, status: drift ? 'DRIFT' : 'ok', ratio, note: dh ? `height ${a.height}->${b.height}` : '' });
}
for (const f of fs.readdirSync(BASELINE).filter((f) => f.endsWith('.png'))) if (!fs.existsSync(path.join(cur, f))) rows.push({ file: f, status: 'MISSING', ratio: null });
for (const r of rows) console.log(`${r.status.padEnd(7)} ${r.file.padEnd(46)} ${r.ratio === null ? '' : (r.ratio * 100).toFixed(2) + '%'} ${r.note ?? ''}`);
const bad = rows.filter((r) => r.status !== 'ok');
console.log(`\n${rows.length - bad.length}/${rows.length} within tolerance (${MAX_DIFF * 100}%)`);
fs.writeFileSync(path.join(here, 'last-run.json'), JSON.stringify({ at: new Date().toISOString(), baseline: BASELINE, max_diff: MAX_DIFF, rows }, null, 2));
process.exit(bad.length ? 1 : 0);
