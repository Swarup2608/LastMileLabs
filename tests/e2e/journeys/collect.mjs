// After the runs: merges .forge/reports/e2e/results-*.json (latest file wins per journey × project), copies each test's video to
// .forge/reports/e2e/videos/<journey>-<project>-<slug>.webm, writes videos/index.html (grouped by role, captions, pass/fail),
// summary.json, and prints markdown tables (matrix, videos) for .forge/reports/e2e.md.
// Usage: node tests/e2e/journeys/collect.mjs
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');
const OUT = join(ROOT, '.forge', 'reports', 'e2e');
const VIDEOS = join(OUT, 'videos');
mkdirSync(VIDEOS, { recursive: true });

const files = readdirSync(OUT).filter((f) => /^results-.*\.json$/.test(f)).map((f) => ({ f, t: statSync(join(OUT, f)).mtimeMs })).sort((a, b) => a.t - b.t);
const byKey = new Map();
const walk = (s, file, acc) => { for (const x of s.suites ?? []) walk(x, file, acc); for (const sp of s.specs ?? []) acc.push({ sp, file }); };
for (const { f } of files) {
  const acc = [];
  for (const s of JSON.parse(readFileSync(join(OUT, f), 'utf8')).suites) walk(s, f, acc);
  for (const { sp } of acc) for (const t of sp.tests) {
    const ann = Object.fromEntries(t.annotations.map((a) => [a.type, a.description]));
    const id = ann.journey ?? sp.title.split(' ')[0];
    byKey.set(`${id}|${t.projectName}`, { id, project: t.projectName, title: sp.title, ann, tags: t.tags ?? [], results: t.results, status: t.status, file: f });
  }
}

const rows = [...byKey.values()].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }) || a.project.localeCompare(b.project));
for (const r of rows) {
  const last = r.results.at(-1);
  r.final = last?.status ?? 'not run';
  r.flaky = r.status === 'flaky' || (r.results.length > 1 && r.final === 'passed');
  r.ms = last?.duration ?? 0;
  r.err = (last?.error?.message ?? '').replace(/\u001b\[[0-9;]*m/g, '').split('\n').find((l) => l.trim()) ?? '';
  r.attempts = r.results.length;
  const slug = r.ann.video ?? r.id.toLowerCase();
  const vid = last?.attachments?.find((a) => a.name === 'video' && a.path);
  r.videoFile = null;
  if (vid && existsSync(vid.path)) { r.videoFile = `${r.id}-${r.project}-${slug}.webm`; copyFileSync(vid.path, join(VIDEOS, r.videoFile)); }
  const trace = last?.attachments?.find((a) => a.name === 'trace' && a.path);
  r.trace = trace ? relative(ROOT, trace.path) : null;
  r.what = r.title.replace(/^J\d+\s+/, '').replace(/\s*\([^)]*\)\s*$/, '');
  r.roleLabel = r.ann.role ?? '';
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const passed = rows.filter((x) => x.final === 'passed').length;
const groups = new Map();
for (const r of rows) { const g = r.roleLabel.split('+')[0] || 'other'; (groups.get(g) ?? groups.set(g, []).get(g)).push(r); }
const order = ['anonymous', 'client', 'viewer', 'cs_agent', 'admin', 'other'];
writeFileSync(join(VIDEOS, 'index.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Stage 9 end-to-end journeys (video)</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:24px auto;max-width:1100px;padding:0 16px;color:#1b1b1b}
h1{font-size:22px}h2{font-size:18px;margin-top:40px;border-bottom:2px solid #333;padding-bottom:4px}figure{margin:0 0 28px;border-top:1px solid #ddd;padding-top:14px}
figcaption{margin-bottom:8px}.ok{color:#11632f;font-weight:600}.bad{color:#a11;font-weight:600}.flaky{color:#8a5a00;font-weight:600}
video{width:100%;max-width:1000px;background:#000}video.mobile{max-width:390px}code{font-size:13px}.meta{color:#555;font-size:13px}</style></head><body>
<h1>Stage 9 end-to-end journeys, real backend (mocks off)</h1>
<p>${passed}/${rows.length} journey runs passed. Web http://localhost:3100 to API http://localhost:4100, contract 1.2.0, scratch database lml_e2e. Each video is one journey in one project (browser and viewport).</p>
${[...groups.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([g, list]) => `<h2>Role: ${esc(g)}</h2>
${list.map((x) => `<figure id="${esc(x.id)}-${esc(x.project)}"><figcaption><span class="${x.final === 'passed' ? (x.flaky ? 'flaky' : 'ok') : 'bad'}">${x.final === 'passed' ? (x.flaky ? 'PASS (flaky)' : 'PASS') : x.final.toUpperCase()}</span> · <b>${esc(x.id)}</b> · ${esc(x.what)}<br><span class="meta">roles: ${esc(x.roleLabel)} · story: ${esc(x.ann.story ?? '')} · AT: ${esc(x.ann.at || 'none')} · project: ${esc(x.project)} · ${(x.ms / 1000).toFixed(1)} s</span>${x.err ? `<br><code>${esc(x.err.slice(0, 300))}</code>` : ''}</figcaption>
${x.videoFile ? `<video controls preload="metadata" class="${/390/.test(x.project) ? 'mobile' : ''}" src="${esc(x.videoFile)}"></video>` : '<p>No video recorded.</p>'}</figure>`).join('\n')}`).join('\n')}
</body></html>
`);

writeFileSync(join(OUT, 'summary.json'), JSON.stringify(rows.map(({ results, ...r }) => r), null, 1));
const mark = (r) => (!r ? '' : r.final === 'passed' ? (r.flaky ? 'pass (flaky)' : 'pass') : `**${r.final}**`);
const projects = ['chromium-1440', 'chromium-390', 'webkit-390', 'webkit-1440'];
const ids = [...new Set(rows.map((r) => r.id))];
console.log('## matrix');
console.log(`| Journey | Role | What | Story | ${projects.join(' | ')} |\n|---|---|---|---|${projects.map(() => '---').join('|')}|`);
for (const id of ids) {
  const any = rows.find((r) => r.id === id);
  console.log(`| ${id} | ${any.roleLabel} | ${any.what.replace(/\|/g, '\\|')} | ${any.ann.story ?? ''} | ${projects.map((p) => mark(rows.find((r) => r.id === id && r.project === p)) || 'n/a').join(' | ')} |`);
}
console.log('\n## videos');
console.log('| Journey | Project | Result | Video |\n|---|---|---|---|');
for (const r of rows) console.log(`| ${r.id} ${r.what.slice(0, 70).replace(/\|/g, '\\|')} | ${r.project} | ${mark(r)} | ${r.videoFile ? `\`.forge/reports/e2e/videos/${r.videoFile}\`` : '-'} |`);
console.log('\n## at-map');
const atMap = {};
for (const r of rows) for (const a of (r.ann.at ?? '').split(',').filter(Boolean)) (atMap[a] ??= []).push(r);
for (const a of Object.keys(atMap).sort()) console.log(`| ${a} | ${[...new Set(atMap[a].map((r) => r.id))].join(', ')} | ${atMap[a].every((r) => r.final === 'passed') ? 'pass' : 'FAIL'} |`);
console.log(`\n${passed}/${rows.length} runs passed; ${rows.filter((r) => r.flaky).length} flaky; videos in ${relative(ROOT, VIDEOS)}`);
