// npm run seed → idempotent load + regression assertions (schema.md "Seed data" table).
import { env } from '../config/env';
import { closeDb, connectDb } from '../db/client';
import { closeRedis } from '../redis/client';
import { runSeed } from './run';
import { seedAssertions } from './assertions';

const t0 = Date.now();
await connectDb();
console.log(`seeding ${env.MONGODB_DB} from ${env.DATA_DIR}`);
await runSeed({ log: (s) => console.log(`  ${s}`) });
const checks = await seedAssertions();
let failed = 0;
for (const c of checks) {
  if (!c.ok) failed++;
  console.log(`  ${c.ok ? 'PASS' : 'FAIL'}  ${c.check}: ${c.actual}${c.ok ? '' : ` (expected ${c.expected})`}`);
}
console.log(`seed ${failed ? 'FAILED' : 'ok'} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
await closeRedis();
await closeDb();
process.exit(failed ? 1 : 0);
