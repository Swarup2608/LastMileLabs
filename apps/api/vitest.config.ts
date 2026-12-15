// Test config. Every suite runs against a dedicated Mongo database (default `lml_test`, dropped and re-seeded once
// per run by test/global-setup.ts) with secrets generated for this run only: nothing is read from the repo .env.
// LLM off (degraded mode, D-15), Redis off (Mongo / in-memory fallbacks), clock override on.
import { randomBytes } from 'node:crypto';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { defineConfig } from 'vitest/config';
import { OFFSET_ENV, computeClockOffset, installFromEnv } from './test/pin-clock';

const secret = (n: number) => randomBytes(n).toString('base64url');

const testEnv: Record<string, string> = {
  NODE_ENV: 'test',
  LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
  MONGODB_URI: process.env.TEST_MONGODB_URI ?? 'mongodb://localhost:27017',
  MONGODB_DB: process.env.TEST_MONGODB_DB ?? 'lml_test',
  DATA_DIR: '../../last_mile_labs',
  CORS_ORIGIN: 'http://localhost:3000',
  PUBLIC_WEB_URL: 'http://localhost:3000',
  SESSION_SECRET: secret(48),
  UPDATE_TOKEN_SECRET: secret(48),
  TICK_SECRET: secret(24),
  INTAKE_API_TOKEN: secret(32),
  SEED_PASSWORD_VIEWER: secret(18),
  SEED_PASSWORD_CS_AGENT: secret(18),
  SEED_PASSWORD_ADMIN: secret(18),
  SEED_RANDOM_SEED: '20261104',
  AZURE_OPENAI_ENDPOINT: '',
  AZURE_OPENAI_API_KEY: '',
  AZURE_OPENAI_DEPLOYMENT: '',
  REDIS_URL: '',
  QUEUE_ENABLED: 'false',
  ALLOW_CLOCK_OVERRIDE: 'true',
  SWEEP_INTERVAL_MS: '0',
};
// One clock offset for the whole run (pin-clock.ts): "now" starts at the next 12:00 IST, so the suite is hour-independent.
testEnv[OFFSET_ENV] = process.env[OFFSET_ENV] ?? String(computeClockOffset());
// global-setup runs in this process; workers get the same values through test.env
Object.assign(process.env, testEnv);
installFromEnv();

/** Files run one at a time in path order (shared test DB; rules activation runs last). */
class PathSequencer extends BaseSequencer {
  async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return [...files].sort((a, b) => a.moduleId.localeCompare(b.moduleId));
  }
}

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    env: testEnv,
    globalSetup: ['test/global-setup.ts'],
    setupFiles: ['test/setup-clock.ts'],
    fileParallelism: false,
    sequence: { sequencer: PathSequencer },
    testTimeout: 60_000,
    hookTimeout: 180_000,
    pool: 'forks',
  },
});
