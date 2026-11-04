// Migration runner. Every migration is idempotent and is re-applied on each run (validators and indexes
// stay in sync with code); first application time is tracked in `migrations`.
import type { Db } from 'mongodb';
import * as m001 from './migrations/001-collections';
import * as m002 from './migrations/002-indexes';
import * as m003 from './migrations/003-rules-v1';

const MIGRATIONS: [string, (db: Db) => Promise<void>][] = [
  ['001-collections', m001.up],
  ['002-indexes', m002.up],
  ['003-rules-v1', m003.up],
];

export async function migrate(db: Db): Promise<string[]> {
  const applied: string[] = [];
  for (const [id, up] of MIGRATIONS) {
    await up(db);
    const r = await db.collection<{ _id: string; applied_at: Date }>('migrations').updateOne({ _id: id }, { $setOnInsert: { applied_at: new Date() } }, { upsert: true });
    if (r.upsertedCount) applied.push(id);
  }
  return applied;
}
