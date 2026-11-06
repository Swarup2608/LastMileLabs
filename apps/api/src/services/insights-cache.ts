// insights_cache reader: Redis L1 (lml:ins:<rules_version>:<key>, 1 h TTL) in front of Mongo.
import { cols } from '../db/client';
import { AppError } from '../lib/errors';
import { cacheDelPattern, cacheGet, cacheSet } from '../redis/client';
import { refData } from './refdata';

export async function cachedPayload<T>(key: string, version?: string): Promise<T> {
  const v = version ?? (await refData()).rules.version;
  const l1 = await cacheGet<T>(`ins:${v}:${key}`);
  if (l1 !== undefined) return l1;
  const doc = await cols.insights().findOne({ _id: `${v}|${key}` });
  if (!doc) throw new AppError('INTERNAL', `Insights "${key}" not computed for rules ${v}; run npm run seed`, undefined, 503);
  await cacheSet(`ins:${v}:${key}`, doc.payload, 3600);
  return doc.payload as T;
}

export async function clearInsightsL1(): Promise<void> {
  await cacheDelPattern('ins:*');
}
