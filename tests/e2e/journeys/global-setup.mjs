// One API login per role for the whole run (the login limiter allows 20 per IP per 15 min, BLUEPRINT R-AUTH), cookies cached
// in .auth/cookies.json (gitignored). Passwords come from the root .env and are never printed.
import { request } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(here, '..', '..', '..');
export default async function globalSetup() {
  if (existsSync(join(ROOT, '.env'))) process.loadEnvFile(join(ROOT, '.env'));
  const BASE = (process.env.WEB_BASE ?? 'http://localhost:3100').replace(/\/$/, '');
  const accounts = {
    viewer: ['viewer@lastmilelabs.example', process.env.SEED_PASSWORD_VIEWER],
    cs_agent: ['cs@lastmilelabs.example', process.env.SEED_PASSWORD_CS_AGENT],
    admin: ['admin@lastmilelabs.example', process.env.SEED_PASSWORD_ADMIN],
  };
  const out = {};
  const file = join(here, '.auth', 'cookies.json');
  const cached = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  for (const [role, [email, password]] of Object.entries(accounts)) {
    if (cached[role]) { // reuse a still-valid session: the login limiter is 20 per IP per 15 min
      const probe = await request.newContext({ baseURL: BASE, storageState: { cookies: cached[role], origins: [] } });
      const ok = (await probe.get('/api/auth/me')).status() === 200;
      await probe.dispose();
      if (ok) { out[role] = cached[role]; continue; }
    }
    const ctx = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: BASE } });
    const r = await ctx.post('/api/auth/login', { data: { email, password } });
    if (r.status() !== 200) throw new Error(`global setup: login ${role} → ${r.status()}`);
    out[role] = (await ctx.storageState()).cookies;
    await ctx.dispose();
  }
  mkdirSync(join(here, '.auth'), { recursive: true });
  writeFileSync(join(here, '.auth', 'cookies.json'), JSON.stringify(out));
}
