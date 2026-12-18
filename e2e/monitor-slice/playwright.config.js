// COMP-MONITOR-SLICE-EXP-1 E0: run with `node_modules/.bin/playwright test -c e2e/monitor-slice/playwright.config.js`.
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.js$/,
  workers: 1, // one shared seed server whose scenario is switched per test
  retries: 0,
  reporter: [['list'], ['json', { outputFile: path.join(process.env.SM_SCRATCH_ROOT || tmpdir(), 'monitor-slice-results.json') }]],
  timeout: 45_000,
  expect: { timeout: 4_000 },
  globalSetup: './setup.mjs',
  outputDir: path.join(process.env.SM_SCRATCH_ROOT || tmpdir(), 'monitor-slice-artifacts'),
  use: { headless: true, channel: 'chromium-headless-shell', viewport: { width: 1440, height: 900 }, timezoneId: 'UTC', locale: 'en-GB' },
});
