// Process entry: connect Mongo, run migrations (idempotent), start the sweep interval and the optional BullMQ worker,
// then listen. Shuts down cleanly on SIGTERM/SIGINT (Render restarts).
import { createApp } from './app';
import { env } from './config/env';
import { closeDb, connectDb } from './db/client';
import { migrate } from './db/migrate';
import { startQueueWorker, stopQueue } from './jobs/queue';
import { logger } from './lib/logger';
import { closeRedis, getRedis } from './redis/client';
import { startSweepInterval, stopSweepInterval } from './services/system';

const db = await connectDb();
const applied = await migrate(db);
if (applied.length) logger.info({ applied }, 'migrations applied');
getRedis(); // connect early when REDIS_URL is set; absent = degraded mode
startSweepInterval();
await startQueueWorker();

const server = createApp().listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV, redis: env.REDIS_URL ? 'configured' : 'off', llm: env.AZURE_OPENAI_ENDPOINT ? 'configured' : 'off' }, 'lml-api listening');
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  stopSweepInterval();
  server.close();
  await stopQueue();
  await closeRedis();
  await closeDb();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
