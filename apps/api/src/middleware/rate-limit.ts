// Rate limits (BLUEPRINT §9, R-AUTH). express-rate-limit with a failover store: Redis (rate-limit-redis) while
// Redis is healthy, in-memory counters otherwise (03-stack.md change log). A limiter never fails a request because
// Redis is down. 429 responses use the error envelope and carry Retry-After (seconds).
import type { NextFunction, Request, Response } from 'express';
import { MemoryStore, type IncrementResponse, type Options, type Store, rateLimit } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { env } from '../config/env';
import { sha256 } from '../lib/ids';
import { logger } from '../lib/logger';
import { getRedis, redisAvailable } from '../redis/client';

const stores: FailoverStore[] = [];

class FailoverStore implements Store {
  private memory = new MemoryStore();
  private redis: RedisStore | null = null;
  private options!: Options;
  prefix: string;
  constructor(readonly name: string) {
    this.prefix = `${env.REDIS_KEY_PREFIX}rl:${name}:`;
    stores.push(this);
  }
  init(options: Options): void {
    this.options = options;
    this.memory.init(options);
  }
  private remote(): RedisStore | null {
    if (!redisAvailable()) return null;
    if (!this.redis) {
      const r = getRedis()!;
      this.redis = new RedisStore({ prefix: this.prefix, sendCommand: (...args: string[]) => r.call(args[0], ...args.slice(1)) as never });
      this.redis.init(this.options);
    }
    return this.redis;
  }
  async increment(key: string): Promise<IncrementResponse> {
    const r = this.remote();
    if (r) {
      try {
        return await r.increment(key);
      } catch (e) {
        logger.debug({ err: (e as Error).message, store: this.name }, 'rate-limit redis failed; memory fallback');
      }
    }
    return this.memory.increment(key);
  }
  async decrement(key: string): Promise<void> {
    const r = this.remote();
    if (r) await r.decrement(key).catch(() => this.memory.decrement(key));
    else this.memory.decrement(key);
  }
  async resetKey(key: string): Promise<void> {
    this.memory.resetKey(key);
    await this.remote()?.resetKey(key).catch(() => undefined);
  }
  async resetAll(): Promise<void> {
    this.memory.resetAll();
  }
}

/** Tests: clear every in-memory counter. */
export async function resetRateLimits(): Promise<void> {
  for (const s of stores) await s.resetAll();
}

function rateLimitedHandler(req: Request, res: Response, _next: NextFunction, options: Options): void {
  const reset = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
  const seconds = Math.max(1, Math.ceil(((reset ? reset.getTime() : Date.now() + options.windowMs) - Date.now()) / 1000));
  res.setHeader('Retry-After', String(seconds));
  res.status(429).json({ error: { code: 'RATE_LIMITED', message: `Too many requests. Try again in ${Math.ceil(seconds / 60)} min.`, details: { retry_after_seconds: seconds } } });
}

const make = (name: string, windowMs: number, limit: number, extra: Partial<Options> = {}) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: new FailoverStore(name),
    handler: rateLimitedHandler,
    ...extra,
  });

const MIN = 60_000;

/** 20 login requests per IP per 15 min (all outcomes). */
export const loginIpLimiter = make('login-ip', 15 * MIN, 20);

/** 5 failed logins per email per 15 min; the 6th attempt is refused even with the right password (AT-35). */
export const loginEmailLimiter = make('login-email', 15 * MIN, 5, {
  keyGenerator: (req) => {
    const e = (req.body as { email?: unknown } | undefined)?.email;
    return sha256(typeof e === 'string' ? e.trim().toLowerCase() : '<invalid>');
  },
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => res.statusCode !== 401,
});

export const healthLimiter = make('health', MIN, 60);
export const headlineLimiter = make('headline', MIN, 60);
export const publicUpdateLimiter = make('public-update', MIN, 20);
export const tickLimiter = make('tick', MIN, 12);
/** 30 email-intake requests per minute per session user (the "token"). */
export const emailIntakeLimiter = make('email-intake', MIN, 30, { keyGenerator: (req) => (req.auth?.kind === 'staff' ? req.auth.user_id : 'anonymous') });
