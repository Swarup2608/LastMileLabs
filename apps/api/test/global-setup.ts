// Drops the test database and runs the real seed once (fresh-DB path: migrations + CSV load + derived analytics +
// synthetic inventory + users + today's demo batch). Refuses to touch a database whose name does not end in _test.
import { closeDb, connectDb } from '../src/db/client';
import { closeRedis } from '../src/redis/client';
import { runSeed } from '../src/seed/run';

export default async function setup(): Promise<void> {
  const name = process.env.MONGODB_DB ?? '';
  if (!/_test$/.test(name)) throw new Error(`Refusing to drop "${name}": test database names must end in _test`);
  const db = await connectDb();
  await db.dropDatabase();
  const t0 = Date.now();
  await runSeed();
  process.stdout.write(`[global-setup] seeded ${name} in ${((Date.now() - t0) / 1000).toFixed(1)} s\n`);
  await closeRedis();
  await closeDb();
}
