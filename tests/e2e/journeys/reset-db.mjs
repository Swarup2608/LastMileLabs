// Seeded DB reset per run: drops the scratch database (only names starting with lml_e2e are allowed) and re-seeds it.
// Stop the e2e API first. Usage: MONGODB_DB=lml_e2e node tests/e2e/journeys/reset-db.mjs
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');
process.loadEnvFile(join(ROOT, '.env'));
const db = process.env.MONGODB_DB;
if (!db || !db.startsWith('lml_e2e')) throw new Error(`refusing to drop "${db}": only lml_e2e* scratch databases may be reset`);
const { MongoClient } = createRequire(join(ROOT, 'apps/api/package.json'))('mongodb');
const c = new MongoClient(process.env.MONGODB_URI);
await c.connect();
await c.db(db).dropDatabase();
await c.close();
const r = spawnSync('npm', ['run', 'seed', '-w', 'apps/api'], { cwd: ROOT, stdio: 'inherit', env: process.env });
process.exit(r.status ?? 1);
