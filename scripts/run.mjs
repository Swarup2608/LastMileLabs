// Runs the API and the web app together from the repo root, with prefixed output.
// Usage: node scripts/run.mjs dev     -> API (tsx watch) + web (next dev)
//        node scripts/run.mjs start   -> API (tsx) + web (next start; run `npm run build` first)
// Ports come from the root .env: PORT for the API (default 4000), WEB_PORT for the web (default 3000).
// Ctrl-C stops both; if either process exits, the other is stopped too.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2] ?? 'dev';
if (mode !== 'dev' && mode !== 'start') {
  console.error(`unknown mode "${mode}" (use dev or start)`);
  process.exit(2);
}

const env = { ...process.env };
const rootEnv = join(ROOT, '.env');
if (!existsSync(rootEnv)) {
  console.error('No .env at the repo root. Copy .env.example to .env and fill it in first.');
  process.exit(1);
}
process.loadEnvFile(rootEnv); // only to print the URLs; each app loads .env itself
const apiPort = process.env.PORT || '4000';
const webPort = process.env.WEB_PORT || '3000';

if (mode === 'start' && !existsSync(join(ROOT, 'apps/web/.next/BUILD_ID'))) {
  console.error('No production build of the web app. Run `npm run build` first.');
  process.exit(1);
}

const colors = { api: '\x1b[36m', web: '\x1b[35m' };
const reset = '\x1b[0m';
const children = [];
let stopping = false;

function run(name, workspace) {
  const child = spawn('npm', ['run', mode, '-w', workspace], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const tag = `${colors[name]}[${name}]${reset} `;
  for (const stream of [child.stdout, child.stderr]) {
    let buf = '';
    stream.on('data', (chunk) => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) process.stdout.write(tag + line + '\n');
    });
  }
  child.on('exit', (code, signal) => {
    if (!stopping) {
      console.log(`${tag}exited (${signal ?? code}); stopping the other process`);
      stop(code ?? 1);
    }
  });
  children.push(child);
}

function stop(code = 0) {
  stopping = true;
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  setTimeout(() => process.exit(code), 1500).unref();
}

for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => stop(0));

console.log(`Starting LastMile Labs Control Tower (${mode})`);
console.log(`  web  http://localhost:${webPort}`);
console.log(`  api  http://localhost:${apiPort}/api/health   docs http://localhost:${apiPort}/docs`);
run('api', 'apps/api');
run('web', 'apps/web');
