// The automatic summary calls of this project, shown with Monitor's work list: the packaged page over a throwaway
// workspace and the efforts fixtures, the real status route and cache. No model runs: the server is under NODE_ENV=test
// and the sandbox's agent commands are stand-ins that refuse, so a pass is counted and then fails.
import { expect, test } from '@playwright/test';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { makeSandbox, startServer, stopAll } from '../scripts/flows/flow-env.mjs';

test.use({ channel: 'chrome', headless: true, viewport: { width: 1440, height: 900 } });
const evidence = resolve(process.env.V21_EVIDENCE || '../evidence');
const sgtDay = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

async function shot(page, name) {
  mkdirSync(evidence, { recursive: true });
  await page.screenshot({ path: join(evidence, name + '.png') });
}

/** Server over a throwaway workspace with real effort sources. `cache` is the summaries cache as found on disk. */
async function onMonitor(page, { summaries, cache }, body) {
  const sb = makeSandbox('v21-usage');
  const saved = { ...process.env };
  let server;
  try {
    const fx = join(sb.work, 'efforts');
    cpSync(resolve('test/fixtures/efforts'), fx, { recursive: true });
    const config = join(sb.ws, '.compose/compose.json');
    if (summaries) writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config)), summaries }));
    if (cache !== undefined) {
      mkdirSync(join(sb.ws, '.compose/data'), { recursive: true });
      writeFileSync(join(sb.ws, '.compose/data/effort-summaries.json'), cache);
    }
    Object.assign(process.env, { COMPOSE_EFFORTS_OPS_ROOT: join(fx, 'ops'), STRATUM_STATE_ROOT: join(fx, 'flows'), WAVE_CLAIMS_DIR: join(fx, 'claims') });
    server = await startServer(sb, new Set());
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(server.base + '/?view=first');
    await expect(page.locator('.efforts h2')).toBeVisible({ timeout: 25_000 });
    await body(server);
    expect(errors).toEqual([]);
  } finally {
    await stopAll(server?.child);
    sb.remove();
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

const line = (page) => page.getByTestId('summary-usage');
const refresh = (page) => page.getByRole('button', { name: 'Refresh data' }).click();
const used = (passesToday) => JSON.stringify({ version: 1, day: sgtDay(), passesToday });
const WHOSE = 'Automatic summary calls for this project on this computer';

test('with no setting, Monitor shows the calls used today out of 20, on the home page and on all work', async ({ page }) => {
  await onMonitor(page, {}, async (server) => {
    const status = async () => (await (await fetch(server.base + '/api/efforts/summaries/status')).json());
    await expect.poll(async () => (await status()).passesToday).toBe(1);
    await refresh(page);
    await expect(line(page)).toHaveText(WHOSE + ': 1 of 20 used today. At 20, changed work shows its source titles until midnight Singapore time.');
    await shot(page, 'usage-a-home');
    await page.getByRole('button', { name: /^All work/ }).first().click();
    await expect(line(page)).toContainText('1 of 20 used today.');
    await shot(page, 'usage-b-all-work');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(line(page)).toBeVisible();
    await shot(page, 'usage-c-narrow');
  });
});

test('at the limit it says the limit is reached and what shows instead', async ({ page }) => {
  await onMonitor(page, { cache: used(20) }, async () => {
    await expect(line(page)).toHaveText(WHOSE + ': 20 of 20 used today. The limit is reached: changed work shows its source titles until midnight Singapore time.');
    await shot(page, 'usage-d-reached');
  });
});

test('a limit of 0 and summaries turned off each say that no calls are made', async ({ page }) => {
  await onMonitor(page, { summaries: { max_passes_per_day: 0 } }, async () => {
    await expect(line(page)).toHaveText(WHOSE + ': 0 of 0 used today. The limit is 0, so none are made. Changed work shows its source titles.');
    await shot(page, 'usage-e-zero');
  });
  await onMonitor(page, { summaries: { enabled: false }, cache: used(4) }, async () => {
    await expect(line(page)).toHaveText(WHOSE + ': turned off, 4 used today. Changed work shows its source titles.');
  });
});

test('a status that cannot be read is said, with no number', async ({ page }) => {
  const unknown = WHOSE + ': not known, their status could not be read.';
  await onMonitor(page, { cache: '{ not json' }, async () => {
    await expect(line(page)).toHaveText(unknown);
    await shot(page, 'usage-f-unread');
  });
  await onMonitor(page, {}, async () => {
    await expect(line(page)).toContainText('of 20 used today.');
    await page.route('**/api/efforts/summaries/status', (route) => route.fulfill({ status: 500, body: 'no' }));
    await refresh(page);
    await expect(line(page)).toHaveText(unknown);
  });
});
