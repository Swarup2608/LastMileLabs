// Optional Redis (03-stack.md change log). Mongo stays the system of record; everything here can be lost.
// Degraded when REDIS_URL is blank or the breaker is open (3 failures → open 30 s). Errors never reach users.
import { Redis } from 'ioredis';
import { env } from '../config/env';
import { logger } from '../lib/logger';

let redis: Redis | null = null;
let failures = 0;
let openUntil = 0;
let configuredUrl: string | null = env.REDIS_URL;

export function configureRedis(url: string | null): void {
  configuredUrl = url;
}

export function getRedis(): Redis | null {
  if (!configuredUrl) return null;
  if (!redis) {
    redis = new Redis(configuredUrl, {
      maxRetriesPerRequest: null,
      enableOfflineQueue: false,
      lazyConnect: false,
      retryStrategy: (times) => Math.min(times * 500, 5000),
    });
    redis.on('error', (e) => {
      logger.debug({ err: e.message }, 'redis error');
    });
  }
  return redis;
}

export function redisAvailable(): boolean {
  const r = getRedis();
  return !!r && r.status === 'ready' && Date.now() >= openUntil;
}

export function redisStatus(): 'ok' | 'degraded' | 'disabled' {
  if (!configuredUrl) return 'disabled';
  return redisAvailable() ? 'ok' : 'degraded';
}

function fail(e: unknown) {
  failures++;
  if (failures >= 3) {
    openUntil = Date.now() + 30_000;
    failures = 0;
    logger.warn({ err: (e as Error)?.message }, 'redis breaker open for 30 s');
  }
}

/** Run a Redis op if available; any error → breaker bookkeeping and `undefined`. */
export async function withRedis<T>(fn: (r: Redis) => Promise<T>): Promise<T | undefined> {
  if (!redisAvailable()) return undefined;
  try {
    const out = await fn(getRedis()!);
    failures = 0;
    return out;
  } catch (e) {
    fail(e);
    return undefined;
  }
}

export const key = (k: string) => `${env.REDIS_KEY_PREFIX}${k}`;

export async function cacheGet<T>(k: string): Promise<T | undefined> {
  const v = await withRedis((r) => r.get(key(k)));
  if (!v) return undefined;
  try {
    return JSON.parse(v) as T;
  } catch {
    return undefined;
  }
}

export async function cacheSet(k: string, value: unknown, ttlSeconds: number): Promise<void> {
  await withRedis((r) => r.set(key(k), JSON.stringify(value), 'EX', ttlSeconds));
}

export async function cacheDelPattern(pattern: string): Promise<void> {
  await withRedis(async (r) => {
    const keys = await r.keys(key(pattern));
    if (keys.length) await r.del(...keys);
  });
}

export async function closeRedis(): Promise<void> {
  if (redis) {
    redis.disconnect();
    redis = null;
  }
}
