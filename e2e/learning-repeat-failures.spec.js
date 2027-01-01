// T15. Reuse the two real Stratum texts, including one reported use and
// runs with no offer. No provider or third-party account is needed.
import { test, expect } from '@playwright/test';
import { cpSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';
import { reviewStore } from '../test/helpers/lesson-review.js';

test('compare repeat failures and return from the same Stratum run, including on a phone', async ({ page }) => {
  const sandbox = makeSandbox('test-learning-results');
  const errors = [], writes = [], taken = new Set();
  let store, server, ui, original;
  try {
    store = reviewStore();
    original = Object.fromEntries(Object.keys(store.env).map(key => [key, process.env[key]]));
    Object.assign(process.env, store.env);
    cpSync(join(sandbox.ws, '.compose'), join(store.root, '.compose'), { recursive: true });
    const sb = { ...sandbox, ws: store.root };
    server = await startServer(sb, taken);
    if (process.env.COMPOSE_PACKAGED_UI !== '1') ui = await startCockpit(sb, server, taken);
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', req => {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method()) && new URL(req.url()).pathname !== '/api/desktop/access')
        writes.push([req.method(), new URL(req.url()).pathname]);
    });
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.goto((ui ?? server).base + '/?view=first');
    const nav = page.getByRole('navigation', { name: 'Lifecycle' });
    await nav.getByRole('button', { name: 'Learning loop', exact: true }).click();
    const area = page.getByRole('region', { name: 'Lesson history' });
    await area.getByRole('button', { name: 'Load lesson history' }).click();
    const chart = area.getByRole('region', { name: 'Repeat failures by revision' });
    await expect(chart).toBeVisible({ timeout: 20000 });
    await expect(chart).toContainText('Same guidance in both texts');
    await expect(chart).toContainText('Use was reported for 1 of 4 offers');
    await expect(chart).toContainText('Too few known results to compare');
    await expect(chart.getByText('No runs', { exact: true })).toHaveCount(1);
    const first = chart.getByRole('button', { name: 'Text 1 · Guidance offered · 1 of 3 recurred · Inspect results' });
    const other = chart.getByRole('button', { name: 'Text 1 · No offer · 1 of 2 recurred · Inspect results' });
    const last = chart.getByRole('button', { name: 'Text 2 · Guidance offered · 0 of 1 recurred · Inspect results' });
    await expect(first).toBeVisible();
    await expect(last).toBeVisible();
    const origin = page.url();
    await other.click();
    const dialog = name => page.getByRole('dialog', { name, exact: true });
    const without = dialog('Text 1 · No offer');
    for (const id of store.ids.without) await expect(without.getByText(id)).toBeVisible();
    await expect(without.getByRole('listitem')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(other).toBeFocused();
    await page.setViewportSize({ width: 320, height: 844 });
    await first.press('Enter');
    const results = dialog('Text 1 · Guidance offered');
    await expect(results.getByRole('listitem')).toHaveCount(3);
    await expect(results.getByText(store.ids.late)).toHaveCount(0);
    const failed = results.getByRole('listitem').filter({ hasText: 'Failure recurred' });
    await expect(failed).toContainText(store.ids.failed);
    const inspect = failed.getByRole('button', { name: /Inspect Stratum run/ });
    await inspect.press('Enter');
    const run = dialog('Stratum · plan');
    await expect(run).toContainText(store.ids.failed);
    await expect(run).toContainText("received 'done'", { timeout: 10000 });
    await page.keyboard.press('Escape');
    await expect(inspect).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(first).toBeFocused();
    await expect(page).toHaveURL(origin);
    await area.locator('[data-lesson] > summary').click();
    const totals = area.getByRole('region', { name: 'Runs without the lesson' }).first();
    await expect(totals).toBeVisible();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const panel of [area, chart, totals, area.locator('[data-lesson]')])
        expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    stopAll(ui?.child, server?.child);
    for (const [key, value] of Object.entries(original ?? {})) {
      if (value == null) delete process.env[key];
      else process.env[key] = value;
    }
    store?.remove();
    sandbox.remove();
  }
});
