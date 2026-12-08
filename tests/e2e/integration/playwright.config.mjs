// Stage 8 integration browser tests (real backend, mocks off). Both apps must already be running:
//   API on 4100, web on 3100 (see .forge/reports/integration.md "Run FE+BE together").
// Run from apps/web:  npx playwright test -c ../../tests/e2e/integration/playwright.config.mjs
// Every test is recorded (video + screenshot; trace kept on failure). Videos are copied to
// .forge/reports/integration/videos/ by tests/e2e/integration/collect-videos.mjs.
import { defineConfig, devices } from '@playwright/test';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const OUT = join(here, '..', '..', '..', '.forge', 'reports', 'integration');

export default defineConfig({
  testDir: here,
  testMatch: /.*\.spec\.mjs$/,
  outputDir: join(OUT, 'test-results'),
  fullyParallel: false,
  workers: 1, // one shared database; journeys mutate it
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['json', { outputFile: join(OUT, 'results.json') }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.WEB_BASE ?? 'http://localhost:3100',
    viewport: { width: 1440, height: 900 },
    video: 'on',
    trace: 'retain-on-failure',
    screenshot: 'on',
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
  },
});
