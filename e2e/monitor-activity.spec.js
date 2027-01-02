// A disposable project and its real queue reader, Monitor, Flow and browser history.
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';
import { readFlow } from '../lib/flow-location.js';
import { monitorLocation } from '../lib/monitor-location.js';
import { lastVisitKey, monitorVisit } from '../src/components/cockpit/what/whatRules.js';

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
    const key = lastVisitKey(monitorVisit(project.root));
    const mark = () => page.evaluate(k => Number(localStorage.getItem(k)), key);
    const error = [];
    page.on('pageerror', e => error.push(e.message));
    await page.goto(here);
    await expect(area).toBeVisible({ timeout: 30000 });
    page.setDefaultTimeout(15000);
    await body({ area, here, write, mark, id: project.id, q, ws: sb.ws });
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

test('a record stays open when its product links arrive and closes back to the same work', async ({ page }) => {
  await monitor(page, async ({ area, write, ws }) => {
    const portfolio = () => writeFileSync(join(ws, '.compose', 'roadmap-portfolio.json'), JSON.stringify({
      version: 1, products: [{ id: 'globe', name: 'Atlas', root: 'atlas' }],
    }));
    const directory = join(ws, 'atlas', 'docs', 'features', 'MAP-1');
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'feature.json'), JSON.stringify({
      code: 'MAP-1', description: 'Route map', level: 'feature', links: [], status: 'PLANNED',
    }));
    write('build', {
      'TEST-1': { product: 'ATLAS', project: 'ATLAS', title: 'Label only', state: 'review', dispatched_at: day(-1, 11) },
      'TEST-2': { product: 'Atlas', project: 'Atlas', title: 'Ready one', state: 'ready', ready_at: day(-1, 10) },
    });
    // Cards wait for the first links. Later links arrive by a refresh: delay that request,
    // then allow the real workspace reader to answer it.
    const gate = Promise.withResolvers();
    const route = '**/api/roadmap/reader';
    const card = area.locator('.pm-card');
    const row = area.locator('button.pm-row').filter({ hasText: 'Ready one' });
    const dialog = page.getByRole('dialog', { name: 'Monitor evidence' });
    try {
      await page.reload();
      await expect(card).toHaveCount(3);
      portfolio();
      await page.route(route, async request => { await gate.promise; await request.continue(); });
      await page.getByRole('button', { name: 'Refresh data' }).click();
      await row.click();
      await expect(dialog).toContainText('TEST-2');
    } finally { gate.resolve(); }
    await expect(card).toHaveCount(2);
    await expect(area.getByLabel('Product').locator('option[value="globe"]')).toHaveText('Atlas');
    await expect(dialog).toContainText('TEST-2');
    await expect(dialog).toContainText('Atlas / Atlas');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(row).toBeFocused();
    await page.unroute(route);
  });
});

test('one period across projects, a local release comparison and a direct return from held work', async ({ page }) => {
  await monitor(page, async ({ area, write }) => {
    const record = (project, title, target_release, state = 'review') => ({
      product: 'Atlas', project, title, state, target_release, dispatched_at: day(-2, 11),
    });
    write('build', {
      ASK: record('Maps', 'Confirm source', '2.1.0', 'held'),
      ONE: { ...record('Maps', 'Release fixes', '2.0.2', 'landed'), landed_at: day(-1, 4) },
      TWO: record('Maps', 'Road labels', '2.0.12'),
      LOG: record('Logs', 'Check times'),
      SEARCH: record('Search', 'Place lookup'),
      WEB: { ...record('Web', 'Map page'), source_version: '2.1.1' },
      REPORTS: record('Reports', 'Download data'),
      ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => ['OLD-' + i,
        { ...record('Maps', 'Older landing ' + i, null, 'landed'), product: 'Delta',
          dispatched_at: day(-11), landed_at: day(-10), reviews: [{ at: day(-2) }] }])),

    });
    await page.reload();
    const period = area.getByLabel('Monitor period', { exact: true });
    await period.selectOption('7');
    await area.getByLabel('Product', { exact: true }).selectOption('Delta');
    const older = page.getByRole('dialog', { name: 'Monitor evidence' });
    const inspect = area.locator('.pm-recent').getByRole('button', { name: '5 records' });
    await expect(area.locator('.pm-rate button')).toContainText('0 landings');
    await inspect.click();
    const search = older.getByRole('searchbox', { name: 'Find in these records' });
    await search.fill('OLD-4');
    await expect(older.locator('.pm-row')).toHaveCount(1);
    await older.locator('.pm-row').click();
    await expect(older).toContainText('Outside this period');
    await older.getByRole('button', { name: 'Back to records' }).click();
    await expect(search).toHaveValue('OLD-4');
    await search.press('Escape');
    await expect(inspect).toBeFocused();
    await area.getByLabel('Product', { exact: true }).selectOption('Atlas');
    const card = area.getByRole('group', { name: 'Atlas / Maps' });
    const popup = page.getByRole('dialog', { name: 'Monitor evidence' });
    const held = card.getByRole('button', { name: '1 held' });
    await expect(area.locator('.pm-card')).toHaveCount(5);
    await expect(area.locator('.pm-summary')).toContainText('7 records');
    await expect(area.locator('.pm-coverage')).toContainText('4 records without a release target');
    await held.press('Enter');
    await expect(popup).toContainText('Confirm source');
    await expect(popup).toContainText('ASK · build');
    await page.keyboard.press('Escape');
    await expect(held).toBeFocused();
    await area.getByRole('button', { name: 'Landscape', exact: true }).click();
    const here = page.url();
    const choice = card.getByRole('button', { name: '2.0.x' });
    await choice.click();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    await expect(card).toContainText('2 records · 1 landed');
    await expect(popup).toHaveCount(0);
    expect(page.url()).toBe(here);
    const details = card.getByRole('button', { name: 'View details' });
    await details.click();
    await expect(popup).toContainText('This does not confirm a release');
    const version = popup.getByLabel('Target version');
    await expect(version.locator('option')).toHaveText(['All versions', '2.0.12', '2.0.2']);
    await version.selectOption('2.0.2');
    await expect(popup.locator('.pm-row')).toHaveCount(1);
    await popup.getByRole('button', { name: /Release fixes/ }).click();
    await expect(popup).toContainText('ONE · build');
    await popup.getByRole('button', { name: 'Back to records' }).click();
    await expect(version).toHaveValue('2.0.2');
    await expect(popup.locator('.pm-row')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(details).toBeFocused();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    const cells = card.locator('.pm-sky button');
    await cells.last().press('ArrowLeft');
    await expect(area.locator('.pm-sky [data-current]')).toHaveCount(5);
    await page.keyboard.press('Enter');
    await expect(popup.locator('.pm-row')).toHaveCount(1);
    await expect(popup).toContainText('Release fixes');
    await page.keyboard.press('Escape');
    await expect(cells.nth(5)).toBeFocused();
    await area.getByLabel('Queue state', { exact: true }).selectOption('held');
    await area.getByRole('button', { name: 'Command center', exact: true }).click();
    await period.selectOption('1');
    await expect(area.locator('.pm-layout [aria-pressed=true]')).toHaveText('Command center');
    await expect(area.locator('.pm-summary')).toContainText('0 records');
    await period.selectOption('7');
    await page.reload();
    await expect(area.locator('.pm-table .pm-row')).toHaveCount(1);
    await expect(area.locator('.pm-table .pm-row')).toContainText('Confirm source');
    await expect(area.locator('button.mon-row')).toHaveCount(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await area.getByRole('button', { name: 'Portfolio', exact: true }).click();
    await held.click();
    await expect(popup).toContainText('ASK · build');
    await popup.getByRole('button', { name: /Close/ }).click();
    await expect(held).toBeFocused();
    expect(await area.locator('.pm').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });
});

test('a calendar day keeps multiple products separate and shows exactly what landed before the later fix', async ({ page }) => {
  await monitor(page, async ({ area, write }) => {
    const row = (product, title, h, extra = {}) => ({
      title, product, project: 'Reports', state: 'landed', dispatched_at: day(-3, 18),
      landed_at: day(-1, h), ...extra,
    });
    write('build', {
      IMPORT: row('Ledger', 'Import notes', 11, { fixes: [{ at: day(-1, 21) }] }),
      LINES: row('Ledger', 'Keep line breaks', 15, { reviews: [{ at: day(-2, 13) }, { at: day(-1, 14) }] }),
      DELETE: row('Ledger', 'Ask before deleting', 17),
      EARLY: row('Ledger', 'Earlier change', 14, { landed_at: day(-2, 8), review_done_at: day(-1, 14) }),
    });
    write('audit', { EXPORT: row('Desk', 'Export billing', 13) });
    await page.reload();
    const shortcut = area.getByRole('button', { name: /4 landing records/ });
    await expect(shortcut).toBeVisible({ timeout: 30000 });
    await area.getByLabel('Product', { exact: true }).selectOption('Ledger');
    const date = area.getByRole('button', { name: /3 landing records/ });
    const base = page.url();
    await date.press('Enter');
    const popup = page.getByRole('dialog', { name: 'Monitor evidence' });
    await expect(popup.locator('.pm-title')).toHaveText(['Ask before deleting', 'Keep line breaks', 'Import notes']);
    await expect(popup.locator('time').last()).toHaveAttribute('datetime', day(-1, 11).toISOString());
    const item = popup.getByRole('button', { name: /Import notes/ });
    await item.press('Enter');
    await expect(popup).toContainText('IMPORT · build');
    await popup.getByRole('button', { name: 'Back to records' }).click();
    await expect(item).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(date).toBeFocused();
    expect(page.url()).toBe(base);
    await expect(area.getByLabel('Product', { exact: true })).toHaveValue('Ledger');
  });
});

test('find a linked feature by title without losing the date, product or queue state', async ({ page }) => {
  await monitor(page, async ({ area, ws, write }) => {
    writeFileSync(join(ws, '.compose', 'roadmap-portfolio.json'), JSON.stringify({
      version: 1, products: [{ id: 'globe', name: 'Atlas', root: 'atlas' }],
    }));
    const directory = join(ws, 'atlas', 'docs', 'features', 'MAP-1');
    mkdirSync(directory, { recursive: true });
    const name = 'Accessible walking routes';
    writeFileSync(join(directory, 'feature.json'), JSON.stringify({
      code: 'MAP-1', description: name, level: 'feature', links: [], status: 'PLANNED',
    }));
    write('build', {
      'TEST-SIGN': { title: 'Check ramps', state: 'review', feature: 'MAP-1', dispatched_at: day(-1, 11) },
      'TEST-EARLY': { title: 'Check stops', state: 'landed', feature: 'MAP-1', landed_at: day(-4, 11) },
      'TEST-PAST': { title: 'Rollout', state: 'review', feature: 'MAP-1', dispatched_at: day(-10, 11) },
    });
    await page.reload();
    await expect(area.getByLabel('Product').locator('option[value="globe"]')).toHaveText('Atlas');
    await area.getByLabel('Monitor period').selectOption('7');
    await area.getByRole('button', { name: 'Activity', exact: true }).click();
    const search = area.getByRole('searchbox', { name: 'Find work records' });
    const rows = area.locator('button.mon-row');
    await search.fill(name);
    await expect(rows).toHaveCount(2);
    await area.getByLabel('Product').selectOption('globe');
    await area.getByLabel('Queue state').selectOption('review');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('Check ramps');
    await expect(rows).toContainText(name);
    await search.press('Enter');
    await expect(rows).toBeFocused();
    await expect(rows).toHaveAttribute('aria-expanded', 'false');
    await rows.press('Enter');
    await expect(area.locator('.mon-details')).toContainText('MAP-1');
    const history = area.getByRole('button', { name: 'Feature history', exact: true });
    await expect(history).toBeVisible();
    const monitorUrl = page.url();
    await history.press('Enter');
    const filters = page.getByRole('group', { name: 'History filters' });
    const feature = filters.getByRole('combobox', { name: 'Feature' });
    await expect(feature).toHaveValue('globe:MAP-1');
    await expect(filters.getByLabel('From')).toHaveValue('');
    await expect(filters.getByLabel('Through')).toHaveValue('');
    await page.goBack();
    await expect(page).toHaveURL(monitorUrl);
    await expect(history).toBeFocused();
    await expect(rows).toHaveAttribute('aria-expanded', 'true');
    await page.reload();
    await expect(area.getByLabel('Monitor period')).toHaveValue('7');
    await expect(rows).toHaveAttribute('aria-expanded', 'true');
    await expect(search).toHaveValue(name);
    await expect(area.getByLabel('Queue state')).toHaveValue('review');
    await search.fill('feature:MAP-1');
    await expect(area.getByRole('button', { name: 'Show 1 matching record' })).toBeVisible();
    await search.fill('feature:MAP');
    await expect(rows).toHaveCount(0);
    await expect(search).toBeFocused();
  });
});

test('open the exact feature history and return to Portfolio evidence, without a link on an ambiguous feature', async ({ page }) => {
  await monitor(page, async ({ area, ws, write }) => {
    const products = [{ id: 'one', name: 'Orders', root: 'one' }, { id: 'two', name: 'Stock', root: 'two' }];
    writeFileSync(join(ws, '.compose', 'roadmap-portfolio.json'), JSON.stringify({ version: 1, products }));
    for (const id of ['one', 'two']) {
      const dir = join(ws, id, 'docs/features', 'PLAN-1');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'feature.json'), JSON.stringify({
        code: 'PLAN-1', description: id + ' release', level: 'feature', links: [], status: 'PLANNED',
      }));
    }
    write('build', {
      'TEST-SURE': { title: 'Download inventory', state: 'review', feature: 'two:PLAN-1', dispatched_at: day(-1, 11) },
      'TEST-UNSURE': { title: 'Check shipping', state: 'review', feature: 'PLAN-1', dispatched_at: day(-1, 13) },
    });
    await page.reload();
    await expect(area.getByLabel('Product').locator('option[value="two"]')).toHaveText('Stock');
    const dialog = page.getByRole('dialog', { name: 'Monitor evidence' });
    const history = dialog.getByRole('button', { name: 'Feature history', exact: true });
    await area.locator('button.pm-row').filter({ hasText: 'Check shipping' }).first().click();
    await expect(dialog).toContainText('TEST-UNSURE');
    await expect(history).toHaveCount(0);
    await dialog.getByRole('button', { name: /Close/ }).click();
    await area.locator('button.pm-row').filter({ hasText: 'Download inventory' }).first().click();
    await expect(dialog).toContainText('TEST-SURE');
    await expect(history).toBeVisible();
    const from = page.url();
    await history.press('Enter');
    const filters = page.getByRole('group', { name: 'History filters' });
    await expect(filters.getByRole('combobox', { name: 'Feature' })).toHaveValue('two:PLAN-1');
    await expect(dialog).not.toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(from);
    await expect(dialog).toContainText('TEST-SURE');
    await expect(history).toBeFocused();
    await history.press('Escape');
    await expect(dialog).not.toBeVisible();
  });
});
