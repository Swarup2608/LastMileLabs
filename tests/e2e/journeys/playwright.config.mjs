// Stage 9 journey suite: real backend, mocks off. Servers must already be up (see .forge/reports/e2e.md "Run command"):
// API on 4100, web on 3100, scratch database lml_e2e. Run from apps/web:
//   npx playwright test -c ../../tests/e2e/journeys/playwright.config.mjs [--project chromium-1440] [--grep @main]
// Every test is recorded: video 'on', trace kept on failure, screenshot on failure. One journey per test.
import { defineConfig, devices } from '@playwright/test';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const OUT = join(here, '..', '..', '..', '.forge', 'reports', 'e2e');
const MAIN = /@main/;
const PHASE = process.env.E2E_PHASE ?? 'a'; // 'a' = everything but the login-limit journeys; 'b' = auth journeys on a fresh API (limiter reset)
const phaseGrep = PHASE === 'b' ? /@phase-b/ : undefined;
const phaseInvert = PHASE === 'b' ? undefined : /@phase-b/;
const both = (g) => (PHASE === 'b' ? /(?=.*@main)(?=.*@phase-b)/ : g); // phase B: only the main auth journeys on the other projects

export default defineConfig({
  testDir: here,
  testMatch: /.*\.spec\.mjs$/,
  outputDir: join(OUT, `test-results-${PHASE}${process.env.E2E_RESULT_SUFFIX ?? ''}`), // one directory per run so a later run never wipes earlier videos
  globalSetup: join(here, 'global-setup.mjs'),
  fullyParallel: false,
  workers: 1, // one shared database, journeys mutate it
  retries: Number(process.env.E2E_RETRIES ?? 0),
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['json', { outputFile: join(OUT, `results-${PHASE}${process.env.E2E_RESULT_SUFFIX ?? ''}.json`) }]],
  grepInvert: phaseInvert,
  use: {
    baseURL: process.env.WEB_BASE ?? 'http://localhost:3100',
    video: 'on',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
  },
  projects: [
    { name: 'chromium-1440', grep: phaseGrep, use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, video: { mode: 'on', size: { width: 1440, height: 900 } } } },
    { name: 'webkit-390', grep: both(MAIN), use: { ...devices['iPhone 13'], video: { mode: 'on', size: { width: 390, height: 664 } } } },
    { name: 'chromium-390', grep: both(MAIN), use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, video: { mode: 'on', size: { width: 390, height: 844 } } } },
    { name: 'webkit-1440', grep: both(MAIN), use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 }, video: { mode: 'on', size: { width: 1440, height: 900 } } } },
  ],
});
