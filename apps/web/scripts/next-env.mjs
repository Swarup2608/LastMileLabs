// Runs the Next.js CLI with the repo-root .env loaded (Stage 8 integration fix I-01).
// Next only reads .env files from apps/web, but SESSION_SECRET (proxy.ts session gate) and API_ORIGIN (the /api rewrite
// and the server-side landing headline) live in the root .env next to the API's copy, and must be identical. Variables
// already set in the environment win, so hosts (Vercel) and one-off overrides (API_ORIGIN=… npm run dev) keep control.
// PORT from the root .env is the API's port and is ignored here; the web port is WEB_PORT (default 3000).
// Usage: node scripts/next-env.mjs <next args…>   e.g. node scripts/next-env.mjs dev
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_ENV = join(WEB, '..', '..', '.env');
const apiPort = process.env.PORT;
if (existsSync(ROOT_ENV)) process.loadEnvFile(ROOT_ENV); // does not override variables already set
if (apiPort === undefined) delete process.env.PORT; // never let the API's PORT leak into next

const args = process.argv.slice(2);
const cmd = args[0];
if ((cmd === 'dev' || cmd === 'start') && !args.includes('--port') && !args.includes('-p')) {
  args.push('--port', process.env.WEB_PORT || '3000');
}
const nextBin = createRequire(join(WEB, 'package.json')).resolve('next/dist/bin/next');
const child = spawn(process.execPath, [nextBin, ...args], { cwd: WEB, stdio: 'inherit', env: process.env });
child.on('exit', (code, signal) => (signal ? process.kill(process.pid, signal) : process.exit(code ?? 0)));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill(s));
