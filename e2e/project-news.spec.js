// A02-N1. Use the packaged project, its queue reader and actual browser visits.
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';
import { lastVisitKey, projectVisit } from '../src/components/cockpit/what/whatRules.js';

async function visitHome(page, body, initial = {}) {
  const sb = makeSandbox('test-project-news');
  const q = join(sb.ws, 'ops', 'queues');
  const path = lane => join(q, lane + '-units.json');
  const write = (lane, units) => writeFileSync(path(lane), JSON.stringify({ units }));
  const previous = process.env.COMPOSE_PROCESS_QUEUES_DIR;
  let server, ui;
  try {
    mkdirSync(q, { recursive: true });
    write('build', initial);
    process.env.COMPOSE_PROCESS_QUEUES_DIR = q;
    const taken = new Set();
    server = await startServer(sb, taken);
    if (process.env.COMPOSE_PACKAGED_UI !== '1') ui = await startCockpit(sb, server, taken);
    const base = ui?.base ?? server.base;
    const project = await (await fetch(server.base + '/api/workspace')).json();
    const key = lastVisitKey(projectVisit(project.root));
    const mark = () => page.evaluate(k => Number(localStorage.getItem(k)), key);
    const open = () => page.goto(base + '/?view=dashboard');
    const leave = () => page.goto(base + '/api/workspace');
    const home = page.getByTestId('home');
    const count = home.getByTestId('what-count-landed');
    const news = home.getByRole('region', { name: 'Project landings' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await open();
    await expect(count).toContainText('no earlier visit recorded', { timeout: 30000 });
    if (initial['TEST-0']) {
      await expect(news).toContainText('Latest landing');
      await expect(news).toContainText(initial['TEST-0'].title);
      await expect(count).toHaveAttribute('data-known', 'false');
    }
    await leave();
    const first = await mark();
    expect(first).toBeGreaterThan(0);
    await body({ open, leave, home, news, count, mark, first, write, path, base, dayKey: lastVisitKey(project.root) });
    expect(errors).toEqual([]);
  } finally {
    if (previous === undefined) delete process.env.COMPOSE_PROCESS_QUEUES_DIR;
    else process.env.COMPOSE_PROCESS_QUEUES_DIR = previous;
    stopAll(ui?.child, server?.child);
    sb.remove();
  }
}

const landed = (title, at = Date.now()) => ({ title, state: 'landed', landed_at: new Date(at).toISOString() });

test('returning to the Projects tab keeps the same visit and expanded rows', async ({ page }) => {
  await visitHome(page, async ({ open, count, news, first, write, mark }) => {
    write('build', { 'TEST-1': landed('Import invoices', first), 'TEST-2': landed('Export totals', first) });
    await open();
    await expect(count).toHaveText('2 landed since your last visit');
    await news.getByRole('button', { name: 'Show 1 more' }).click();
    const rows = news.getByRole('listitem');
    await expect(rows).toHaveCount(2);
    // Headless browser tabs may both be visible. Drive the same document event as a tab change.
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect.poll(mark).toBeGreaterThan(first);
    const refreshed = page.waitForResponse(res => new URL(res.url()).pathname === '/api/units/index');
    await page.evaluate(() => {
      delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await refreshed;
    await expect(count).toHaveText('2 landed since your last visit');
    await expect(rows).toHaveText([/Import invoices/, /Export totals/]);
    await expect(news.getByRole('button', { name: '2 landed since your last visit' })).toHaveAttribute('aria-expanded', 'true');
  });
});

test('Projects and Day leave each other’s visit time alone', async ({ page }) => {
  await visitHome(page, async ({ open, leave, mark, first, count, write, base, dayKey }) => {
    const dayMark = () => page.evaluate(k => localStorage.getItem(k), dayKey);
    expect(await dayMark()).toBeNull();
    await page.goto(base + '/?view=day');
    await expect(page.getByTestId('what-count-landed').first()).toContainText('no earlier visit recorded');
    await leave();
    const day = await dayMark();
    expect(Number(day)).toBeGreaterThan(0);
    expect(await mark()).toBe(first);
    write('build', { 'TEST-1': landed('Report invoice totals') });
    await open();
    await expect(count).toHaveText('1 landed since your last visit');
    await leave();
    expect(await dayMark()).toBe(day);
    expect(await mark()).toBeGreaterThan(first);
    await page.goto(base + '/?view=day');
    await expect(page.getByTestId('what-count-landed').first()).toHaveText('1 landed since your last visit');
  });
});

test('Project home names a fresh landing once across refresh and return', async ({ page }) => {
  await visitHome(page, async ({ open, leave, news, count, first, mark, write }) => {
    // A newly recorded whole-second timestamp may be in the previous read's last second.
    write('build', { 'TEST-1': landed('Export invoices', Math.floor(first / 1000) * 1000) });
    await open();
    await expect(count).toHaveText('1 landed since your last visit');
    await expect(news.getByText('Export invoices', { exact: true })).toBeVisible();
    await expect(news.getByRole('button', { name: 'TEST-1', exact: true })).toBeVisible();
    await expect(news.locator('time')).toHaveCount(1);
    await expect(news).toContainText('build');
    expect(await mark()).toBe(first);
    await page.reload();
    await expect(count).toHaveText('0 landed since your last visit');
    expect(await mark()).toBeGreaterThan(first);
    await expect(news).not.toContainText('Export invoices');
    await leave();
    await open();
    await expect(count).toHaveText('0 landed since your last visit');
  });
});

test('a broken project queue leaves its visit open until a successful read', async ({ page }) => {
  await visitHome(page, async ({ open, leave, news, count, first, mark, write, path }) => {
    writeFileSync(path('build'), '{');
    await open();
    await expect(news).toContainText('Some project activity could not be read.');
    await expect(count).toHaveCount(0);
    await leave();
    expect(await mark()).toBe(first);
    await open();
    await expect(news).toContainText('Some project activity could not be read.');
    write('build', { 'TEST-5': landed('Import customer invoices') });
    await news.getByRole('button', { name: 'Retry' }).click();
    await expect(count).toHaveText('1 landed since your last visit');
    await expect(news).toContainText('Import customer invoices');
    await news.getByRole('button', { name: 'TEST-5', exact: true }).click();
    const panel = page.getByTestId('unit-record-panel');
    await expect(panel).toHaveAttribute('data-unit', 'TEST-5');
    await expect(panel.getByTestId('unit-record')).toBeVisible();
    await panel.getByRole('button', { name: 'Close record' }).click();
    await expect(panel).toHaveCount(0);
    await expect(count).toHaveText('1 landed since your last visit');
    await leave();
    expect(await mark()).toBeGreaterThan(first);
  });
});

test('landings keep lane identity, keyboard focus and full names at desktop and phone widths', async ({ page }, info) => {
  await visitHome(page, async ({ open, news, count, first, write }) => {
    const boundary = Math.floor(first / 1000) * 1000;
    write('build', {
      'TEST-1': landed('Add monthly invoice export to customer reports', boundary),
      'TEST-2': landed('Download account history', boundary + 1),
    });
    write('audit', { 'TEST-1': landed('Review how credits are applied to invoice exports', boundary + 2) });
    await open();
    await expect(count).toHaveText('3 landed since your last visit');
    await expect(news.getByRole('listitem')).toHaveCount(1);
    await expect(news.getByRole('listitem')).toContainText('Review how credits are applied');
    await expect(page.getByText('No items in the tracker yet.')).toBeVisible();
    const trigger = news.getByRole('button', { name: '3 landed since your last visit' });
    await trigger.press('Enter');
    const rows = news.getByRole('listitem');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('audit');
    await expect(rows.nth(2)).toContainText('build');
    await expect(news.getByText(/ID shared by multiple records/)).toHaveCount(2);
    await expect(news.getByRole('button', { name: 'TEST-1' })).toHaveCount(0);
    await news.getByRole('button', { name: 'TEST-2' }).press('Escape');
    await expect(trigger).toBeFocused();
    await expect(rows).toHaveCount(1);
    await news.getByRole('button', { name: 'Show 2 more' }).click();
    await expect(trigger).toBeFocused();
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(rows).toHaveCount(3);
      await expect.poll(() => news.evaluate(el => {
        const box = el.getBoundingClientRect();
        return box.left >= 0 && box.right <= window.innerWidth && el.scrollWidth <= el.clientWidth &&
          Array.from(el.querySelectorAll('li, strong, time')).every(row => row.getBoundingClientRect().right <= box.right + 1);
      })).toBe(true);
      await page.screenshot({ path: info.outputPath('home-' + width + '.png') });
    }
    await news.getByRole('button', { name: 'Learning', exact: true }).click();
    await expect(page.getByTestId('room-name')).toHaveText('Learning');
  }, { 'TEST-0': landed('Previous export configuration', Date.now() - 50000) });
});

test('browse a long interval and find a unit beyond the first page without losing the project total', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await visitHome(page, async ({ open, news, count, first, write }) => {
    const entries = Array.from({ length: 805 }, (_, n) => {
      const id = 'TEST-' + String(n + 1).padStart(4, '0');
      return [id, landed(n === 804 ? 'Reconcile customer accounts' : 'Invoice export ' + (n + 1), first)];
    });
    write('build', Object.fromEntries(entries));
    await open();
    await expect(count).toHaveText('805 landed since your last visit');
    await news.getByRole('button', { name: 'Browse all landings' }).click();
    const rows = news.getByRole('listitem');
    await expect(rows).toHaveCount(24);
    await expect(news.getByRole('button', { name: 'Newer landings' })).toBeDisabled();
    await news.getByRole('button', { name: 'Older landings' }).click();
    await expect(news.getByRole('status')).toHaveText('25–48 of 805');
    await expect(rows.first()).toContainText('TEST-0025');
    await page.screenshot({ path: info.outputPath('archive-390.png') });
    const query = news.getByRole('searchbox', { name: 'Filter landings' });
    await query.fill('reconcile');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('TEST-0805');
    await expect(count).toHaveText('805 landed since your last visit');
    await expect(news.getByRole('button', { name: 'Older landings' })).toBeDisabled();
    await query.fill('unlisted');
    await expect(news.getByRole('status')).toHaveText('No matching landings');
    await query.press('Escape');
    await expect(rows).toHaveCount(24);
    await query.press('Escape');
    await expect(rows).toHaveCount(1);
    await expect(news.getByRole('button', { name: '805 landed since your last visit' })).toBeFocused();
    await page.reload();
    await expect(count).toHaveText('0 landed since your last visit');
  });
});
