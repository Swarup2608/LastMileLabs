// Demo recording: one Chromium project at 1440x900, video always on, headless, slowMo so a viewer can follow.
// Servers are started by record.sh (API 4100, web 3100, scratch database lml_e2e). Run from apps/web.
import { defineConfig, devices } from '@playwright/test';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  testDir: here,
  testMatch: /demo\.spec\.mjs$/,
  outputDir: join(here, '.out', 'results'),
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 420_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.WEB_BASE ?? 'http://localhost:3100',
    headless: true,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    video: { mode: 'on', size: { width: 1440, height: 900 } },
    screenshot: 'only-on-failure',
    trace: 'off',
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
    launchOptions: { slowMo: Number(process.env.DEMO_SLOWMO ?? 300) },
  },
  projects: [{ name: 'demo-chromium-1440' }],
});
