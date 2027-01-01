// window-paths: real packaged server, real browser, disposable made-up data. Nothing is mocked.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { at, startProject } from '../test/helpers/v21-window-paths-project.js';

const shots = new URL('../../evidence/', import.meta.url).pathname;
const shot = (page, name) => page.screenshot({ path: join(shots, 'spec-' + name + '.png') });
const today = () => new Date().toLocaleDateString('sv-SE');
let app;
test.beforeAll(async () => { app = await startProject(); });
test.afterAll(() => app?.stop());
test.beforeEach(async ({ page }) => { page.setDefaultTimeout(20_000); await page.setViewportSize({ width: 1280, height: 900 }); });
test.afterEach(async ({ page }, info) => { if (info.status !== info.expectedStatus) await shot(page, 'fail-' + info.title.slice(0, 3) + '-' + info.line); });

const land = (id, title) => {
  const rows = JSON.parse(readFileSync(join(app.queues, 'build-units.json'), 'utf8')).units;
  const ago = s => new Date(Date.now() - s * 1000).toISOString();
  rows[id] = { title, state: 'landed', product: 'Reports', project: 'reports', dispatched_at: ago(3600), author_done_at: ago(600),
    reviews: [{ dispatched_at: ago(500), at: ago(400) }], landed_at: ago(0) };
  app.write('build', rows);
};
test('015 Day keeps its news when Monitor is opened in between', async ({ page }) => {
  test.setTimeout(300_000);
  const nav = async name => { await page.getByRole('button', { name, exact: true }).first().click(); await page.waitForTimeout(5000); };
  const landed = page.locator('[data-testid=what-count-landed]').first();
  await page.goto(app.base + '/?view=first&tab=review');
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await nav('Day');
  // Control: without Monitor in between the landing is news.
  await nav('Review'); land('BLD-105', 'Rename report columns'); await page.waitForTimeout(45_000);
  await nav('Day');
  await expect(landed).toContainText('1 landed since your last visit');
  await shot(page, '015-control');
  await nav('Review'); land('BLD-106', 'Fix invoice rounding'); await page.waitForTimeout(45_000);
  await nav('Monitor'); await nav('Review');
  await nav('Day');
  await shot(page, '015-after-monitor');
  // FAULT: Monitor writes the visit time Day reads, so the landing is no longer news on Day.
  await expect(landed).toContainText('1 landed since your last visit');
});
