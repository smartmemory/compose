// A disposable project and its real queue reader, Monitor, Flow and browser history.
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';
import { readFlow } from '../lib/flow-location.js';
import { monitorLocation } from '../lib/monitor-location.js';
import { lastVisitKey } from '../src/components/cockpit/what/whatRules.js';

const day = (offset, hour = 0) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset, hour);
};

async function monitor(page, body) {
  const sb = makeSandbox('test-monitor');
  const q = join(sb.ws, 'ops', 'queues');
  const write = (lane, units) => writeFileSync(join(q, lane + '-units.json'), JSON.stringify({ units }));
  let server, ui;
  const taken = new Set();
  const previous = process.env.COMPOSE_PROCESS_QUEUES_DIR;
  try {
    mkdirSync(q, { recursive: true });
    write('build', {
      'TEST-1': { title: 'Export invoices', repo: 'billing', state: 'landed', dispatched_at: day(-3, 23),
        reviews: [{ at: day(-2) }, { at: day(-2, 1) }], fixes: [{ at: day(-2, 4) }], landed_at: day(-2, 7) },
      'TEST-2': { title: 'Update invoice tax', repo: 'billing', state: 'review', dispatched_at: day(-1, 8) },
    });
    write('audit', { 'TEST-1': { title: 'Review output', repo: 'ledger', state: 'review', dispatched_at: day(-2, 4) } });
    process.env.COMPOSE_PROCESS_QUEUES_DIR = q;
    server = await startServer(sb, taken);
    if (process.env.COMPOSE_PACKAGED_UI !== '1') ui = await startCockpit(sb, server, taken);
    const base = ui?.base ?? server.base;
    const project = await (await fetch(server.base + '/api/workspace')).json();
    const here = base + '/?view=first';
    const area = page.getByRole('region', { name: 'Project activity' });
    const key = lastVisitKey(project.root);
    const mark = () => page.evaluate(k => Number(localStorage.getItem(k)), key);
    const error = [];
    page.on('pageerror', e => error.push(e.message));
    await page.goto(here);
    await expect(area).toBeVisible({ timeout: 30000 });
    page.setDefaultTimeout(15000);
    await body({ area, here, write, mark, id: project.id, q });
    expect(error).toEqual([]);
  } finally {
    if (previous === undefined) delete process.env.COMPOSE_PROCESS_QUEUES_DIR;
    else process.env.COMPOSE_PROCESS_QUEUES_DIR = previous;
    stopAll(ui?.child, server?.child);
    sb.remove();
  }
}

test('a selected range crosses midnight, keeps separate lane records and returns from Flow', async ({ page }) => {
  await monitor(page, async ({ area, id }) => {
    const bins = area.locator('.mon-bin');
    const counts = area.locator('.mon-metrics b');
    const rows = area.locator('button.mon-row');
    await expect(counts).toHaveText(['3', '3', '1', '1', '1']);
    const heat = area.locator('.mon-cells button');
    const paint = await heat.evaluateAll(buttons => new Set(buttons.map(b => getComputedStyle(b).backgroundColor)).size);
    expect(paint).toBeGreaterThan(1);
    await bins.nth(10).click();
    await expect(rows).toHaveCount(1);
    await area.getByRole('button', { name: 'Extend interval' }).click();
    await bins.nth(11).click();
    await expect(rows).toHaveCount(2);
    await expect(counts).toHaveText(['2', '2', '1', '1', '1']);
    for (const name of ['Trend', 'Calendar', 'Board', 'Skyline']) {
      await area.getByRole('button', { name, exact: true }).click();
      await expect(rows).toHaveCount(2);
      await expect(area.locator('.mon-key')).toContainText('Review · 2');
    }
    await rows.filter({ hasText: 'Export invoices' }).click();
    await expect(area.getByRole('list', { name: 'Recorded milestones' }).locator('li')).toHaveCount(5);
    const selected = monitorLocation(new URL(page.url()).search, id);
    expect([selected.from, selected.until]).toEqual([+day(-3), +day(-1)]);
    const flow = area.getByRole('button', { name: 'Flow', exact: true });
    await flow.click();
    await expect(page.getByRole('region', { name: 'Activity Replay' })).toBeVisible();
    expect(readFlow(new URL(page.url()).search)).toMatchObject({ workspace: id, from: selected.from, until: selected.until });
    await page.goBack();
    await expect(flow).toBeFocused();
    await expect(area.locator('.mon-details')).toContainText('Export invoices');
    await page.reload();
    await expect(area.locator('.mon-details')).toContainText('Export invoices');
    expect(monitorLocation(new URL(page.url()).search, id)).toEqual(selected);
    await area.getByLabel('Repository').selectOption('ledger');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('Review output');
    await area.getByLabel('Monitor period').selectOption('1');
    await expect(area).toContainText('No matching recorded milestones');
    await area.getByRole('button', { name: 'Reset filters' }).click();
    await expect(rows).toHaveCount(3);
  });
});

test('refresh sees a late milestone and an incomplete source cannot advance the last visit', async ({ page }) => {
  await monitor(page, async ({ area, here, write, mark, q }) => {
    await expect(area.locator('button.mon-row')).toHaveCount(3);
    expect(await mark()).toBe(0);
    const leave = async () => {
      await page.getByTestId('overview-nav-review').click();
      await expect(area).toHaveCount(0);
    };
    await leave();
    const first = await mark();
    expect(first).toBeGreaterThan(0);
    write('audit', { 'TEST-3': { title: 'Late review', state: 'review', reviews: [{ at: new Date() }] } });
    await page.goto(here);
    await expect(area).toContainText('1 record changed since your last visit');
    await expect(area.locator('button.mon-row').first()).toContainText('Late review');
    writeFileSync(join(q, 'audit-units.json'), '{');
    await page.getByRole('button', { name: 'Refresh data' }).click();
    await expect(area).toContainText('Partial coverage');
    await expect(area).not.toContainText('since your last visit');
    await leave();
    const latest = await mark();
    expect(latest).toBeGreaterThan(first);
    await page.goto(here);
    await expect(area).toContainText('Partial coverage');
    await leave();
    expect(await mark()).toBe(latest);
    await page.goto(here);
    await expect(area).toContainText('Partial coverage');
    write('audit', { 'TEST-4': { title: 'Restored queue', state: 'landed', landed_at: new Date() } });
    await area.getByRole('button', { name: 'Retry' }).click();
    await expect(area).not.toContainText('Partial coverage');
    await expect(area.locator('button.mon-row').first()).toContainText('Restored queue');
  });
});

test('a project mismatch preserves the current workspace and offers a reset', async ({ page }) => {
  await monitor(page, async ({ area, here, mark }) => {
    await page.goto(here + '&monitorWorkspace=elsewhere&monitorLane=build');
    const original = await mark();
    await expect(page.getByRole('alert').filter({ hasText: 'outside the current project' })).toBeVisible();
    await expect(area).toHaveCount(0);
    expect(await mark()).toBe(original);
    await page.getByRole('button', { name: 'Reset selection' }).click();
    await expect(area.locator('button.mon-row')).toHaveCount(3);
    expect(new URL(page.url()).searchParams.has('monitorWorkspace')).toBe(false);
  });
});

test('on a phone the newest interval starts in view and earlier periods stay reachable without moving the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await monitor(page, async ({ area }) => {
    const bins = area.locator('.mon-bin');
    const inside = el => {
      const frame = el.closest('.mon-grid-wrap').getBoundingClientRect(), r = el.getBoundingClientRect();
      return r.left >= frame.left - 1 && r.right <= frame.right + 1;
    };
    const visible = bin => expect.poll(() => bin.evaluate(inside)).toBe(true);
    await visible(bins.last());
    const readableRange = () => bins.evaluateAll(all => {
      const box = all[0].closest('.mon-grid-wrap').getBoundingClientRect();
      const labels = all.filter(el => {
        const r = el.getBoundingClientRect();
        return r.left + r.width / 2 >= box.left && r.right - r.width / 2 <= box.right;
      }).map(el => el.querySelector('.mon-tick').textContent);
      return labels[0] + ' – ' + labels.at(-1);
    });
    await expect(area.locator('.mon-pager')).toHaveText(await readableRange());
    await area.getByRole('button', { name: 'Show earlier intervals' }).click();
    await visible(bins.first());
    await expect(area.locator('.mon-pager')).toHaveText(await readableRange());
    await bins.first().click();
    await area.getByRole('button', { name: 'Trend', exact: true }).click();
    await visible(bins.first());
    await expect(bins.first()).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await visible(bins.first());
    await area.getByRole('button', { name: 'Show later intervals' }).click();
    await visible(bins.last());
    await expect(area.getByRole('button', { name: 'Show later intervals' })).toBeDisabled();
    await bins.last().focus();
    await page.keyboard.press('Home');
    await expect(bins.first()).toBeFocused();
    await visible(bins.first());
    await page.keyboard.press('End');
    await expect(bins.last()).toBeFocused();
    await visible(bins.last());
    for (const width of [320, 390, 540, 760, 940, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      const box = await area.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    await expect(area.getByRole('button', { name: 'Show earlier intervals' })).toHaveCount(0);
  });
});
