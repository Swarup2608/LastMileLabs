// BullMQ delayed jobs for fix-request timers (03-stack.md change log): jobId = fix_request _id, delay = due_at − now.
// The worker uses the same atomic claim as the sweep, so a request is never sent twice. Any Redis failure falls
// back to the sweep silently.
import { Queue, Worker } from 'bullmq';
import { env } from '../config/env';
import { cols } from '../db/client';
import { clock } from '../lib/clock';
import { logger } from '../lib/logger';
import { redisAvailable } from '../redis/client';

const QUEUE = 'lml-fix-requests';
let queue: Queue | null = null;
let worker: Worker | null = null;

const enabled = () => env.QUEUE_ENABLED && !!env.REDIS_URL && env.NODE_ENV !== 'test';
const connection = () => ({ url: env.REDIS_URL!, maxRetriesPerRequest: null, enableOfflineQueue: false });

function getQueue(): Queue | null {
  if (!enabled()) return null;
  queue ??= new Queue(QUEUE, { connection: connection(), prefix: `${env.REDIS_KEY_PREFIX}bull` });
  queue.on('error', (e) => logger.debug({ err: e.message }, 'queue error'));
  return queue;
}

export async function scheduleFixRequest(id: string, dueAt: Date): Promise<void> {
  const q = getQueue();
  if (!q || !redisAvailable()) return;
  try {
    await q.add('send', { id }, { jobId: id, delay: Math.max(0, dueAt.getTime() - Date.now()), removeOnComplete: true, removeOnFail: 100, attempts: 3, backoff: { type: 'exponential', delay: 5000 } });
  } catch (e) {
    logger.warn({ err: (e as Error).message, id }, 'queue.add failed; sweep will send it');
  }
}

export async function startQueueWorker(): Promise<void> {
  if (!enabled()) return;
  try {
    const { claimAndSendDue } = await import('../services/fix-requests');
    worker = new Worker(
      QUEUE,
      async (job) => {
        await claimAndSendDue(String(job.data.id), clock.now());
      },
      { connection: connection(), prefix: `${env.REDIS_KEY_PREFIX}bull`, concurrency: 2 },
    );
    worker.on('error', (e) => logger.debug({ err: e.message }, 'worker error'));
    // re-queue future drafts at boot (jobId dedupes)
    const drafts = await cols.fixRequests().find({ status: 'draft', demo_batch: { $ne: true }, due_at: { $gt: new Date() } }, { projection: { due_at: 1 } }).toArray();
    for (const d of drafts) await scheduleFixRequest(d._id, d.due_at);
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'queue worker not started; sweep only');
  }
}

export async function stopQueue(): Promise<void> {
  await worker?.close().catch(() => undefined);
  await queue?.close().catch(() => undefined);
  worker = null;
  queue = null;
}
