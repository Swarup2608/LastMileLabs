// Health (drives the degraded banner) and due work (R-SWEEP): sweepDue runs on API requests (throttled ≥ 30 s,
// non-blocking), every SWEEP_INTERVAL_MS in process, and on postTick; the tick also ensures today's demo batch.
// Every trigger is idempotent (atomic claim per fix request; demo_batches unique per IST date).
import { type Health, istDate } from '../domain';
import { env } from '../config/env';
import { cols, pingDb } from '../db/client';
import { clock } from '../lib/clock';
import { logger } from '../lib/logger';
import { llmHealth } from '../llm/client';
import { redisStatus } from '../redis/client';
import { ensureDemoBatch } from './demo';
import { sweepDue } from './fix-requests';
import { refData } from './refdata';

export async function health(): Promise<{ ok: boolean; data: Health }> {
  const dbOk = await pingDb();
  const llm = llmHealth();
  const redis = redisStatus();
  let rulesVersion = 'unknown';
  let demoDate: string | null = null;
  if (dbOk) {
    try {
      rulesVersion = (await refData()).rules.version;
      const latest = await cols.demoBatches().find().sort({ _id: -1 }).limit(1).toArray();
      demoDate = latest[0]?._id ?? null;
    } catch {
      /* reported as degraded below */
    }
  }
  const status = dbOk && llm === 'enabled' && redis !== 'degraded' && rulesVersion !== 'unknown' ? 'ok' : 'degraded';
  return { ok: dbOk, data: { status, db: dbOk ? 'ok' : 'down', llm, redis, rules_version: rulesVersion, demo_date: demoDate, server_time: clock.now().toISOString() } };
}

export async function tick(now: Date) {
  const sent = await sweepDue(now);
  const batch = await ensureDemoBatch(istDate(now));
  return { fix_requests_sent: sent, demo_batch: batch };
}

let lastSweep = 0;
let sweeping = false;
/** Fire-and-forget sweep, at most every 30 s (request-triggered path). */
export function maybeSweep(): void {
  const t = Date.now();
  if (sweeping || t - lastSweep < 30_000) return;
  lastSweep = t;
  sweeping = true;
  sweepDue(clock.now())
    .then((n) => n && logger.info({ sent: n }, 'sweep (request-triggered) sent fix requests'))
    .catch((e) => logger.warn({ err: (e as Error).message }, 'sweep failed'))
    .finally(() => {
      sweeping = false;
    });
}

let timer: NodeJS.Timeout | null = null;
export function startSweepInterval(): void {
  if (timer || env.SWEEP_INTERVAL_MS <= 0) return;
  timer = setInterval(() => {
    lastSweep = 0;
    maybeSweep();
  }, env.SWEEP_INTERVAL_MS);
  timer.unref();
}
export function stopSweepInterval(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
