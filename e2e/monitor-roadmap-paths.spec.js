// T06. A roadmap can have recorded prerequisites even with no execution steps.
// No planning, work or approval changes are permitted in this reading.
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';

const btn = (scope, name) => scope.getByRole('button', { name, exact: true });
const fileLabel = 'Keep export files in the customer’s region';
const setting = 'Region setting on every account';
const wording = 'Export wording in five languages';
const target = 'Regional exports';

function plan(root) {
  const originals = new Map();
  function save(name, object) {
    const text = JSON.stringify(object);
    originals.set(name, text);
    writeFileSync(name, text);
  }
  const products = [{ id: 'one', name: 'Orders', root: 'orders' }, { id: 'two', name: 'Video', root: 'studio' }];
  save(join(root, '.compose/roadmap-portfolio.json'), { version: 1, products });
  function feature(project, code, description, needs = [], status = 'PLANNED') {
    const path = join(root, project, 'docs/features', code);
    mkdirSync(path, { recursive: true });
    const links = needs.map(to_code => ({ kind: 'depends_on', to_code }));
    save(join(path, 'feature.json'), { code, description, level: 'feature', status, links });
  }
  feature('orders', 'EXPORT-4', target, ['EXPORT-3', 'EXPORT-2']);
  feature('orders', 'EXPORT-3', fileLabel, ['EXPORT-1']);
  feature('orders', 'EXPORT-2', wording, [], 'IN_PROGRESS');
  feature('orders', 'EXPORT-1', setting, [], 'IN_PROGRESS');
  feature('orders', 'EXPORT-5', 'Schedule an export', ['EXPORT-6']);
  feature('orders', 'EXPORT-6', 'Account export');
  // The same code in another project must never become a prerequisite.
  feature('studio', 'EXPORT-1', 'Render a video');
  for (let i = 1; i <= 26; i++) feature('studio', 'CLIP-' + i, 'Prepare scene ' + i);
  return () => {
    for (const [name, text] of originals) expect(readFileSync(name, 'utf8')).toBe(text);
  };
}

async function enter(page) {
  const tab = btn(page.getByRole('navigation', { name: 'Lifecycle' }), 'Dependencies');
  await expect(btn(page, 'Monitor').first()).toBeVisible({ timeout: 30000 });
  if (!await tab.isVisible()) await btn(page, 'Navigation').click();
  await tab.click();
  await expect(page.getByTestId('first-screen')).toHaveAttribute('data-page', 'plan');
  await expect(page.getByText(/No dependencies reported for efforts/)).toBeVisible();
  await expect(btn(page, 'Roadmap paths')).toBeVisible();
  await btn(page, 'Roadmap paths').click();
  const paths = page.getByRole('region', { name: 'Parallel paths' });
  await expect(paths).toBeVisible();
  await expect(page.getByTestId('room-name')).toHaveText('Parallel paths');
  const shortcuts = page.getByRole('group', { name: 'Roadmap views', exact: true });
  await expect(shortcuts.getByRole('button')).toHaveText(['Map', 'Graph', 'List']);
  await expect(shortcuts.locator('[aria-selected=true]')).toHaveCount(0);
  return paths;
}

async function checkChart(chart, width) {
  const cards = chart.locator('.lp-card');
  await expect(cards).toHaveCount(4);
  const stages = chart.locator('.lp-stack');
  await expect(stages).toHaveCount(3);
  await expect(stages.first()).toContainText(setting);
  await expect(stages.first()).toContainText(wording);
  await expect(stages.nth(1)).toContainText(fileLabel);
  await expect(stages.last()).toContainText(target);
  await expect(chart).not.toContainText(/Schedule an export|Render a video|Account export/);
  const edges = await chart.locator('.lp-field svg path[marker-start] title').allTextContents();
  expect(edges.sort()).toEqual([
    'one:EXPORT-3 depends on one:EXPORT-1',
    'one:EXPORT-4 depends on one:EXPORT-2',
    'one:EXPORT-4 depends on one:EXPORT-3',
  ]);
  if (width < 500) {
    // No side pan to discover that the first stage has two independent inputs.
    const area = chart.getByLabel('Parallel dependency lanes');
    await expect.poll(() => area.evaluate(box => box.scrollWidth - box.clientWidth)).toBeLessThanOrEqual(1);
    await expect.poll(() => area.evaluate(box => box.scrollTop)).toBe(0);
    for (const name of [setting, wording]) {
      await expect(stages.first().getByText(name, { exact: true })).toBeInViewport({ ratio: 0.95 });
    }
  }
}

for (const width of [1280, 390, 320]) {
  test('from Monitor find just the work that can proceed together for one target at ' + width, async ({ page }) => {
    const sb = makeSandbox('test-monitor-roadmap-paths');
    const errors = [], changes = [];
    let server, ui;
    try {
      const verifyPlan = plan(sb.ws);
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', req => {
        const path = new URL(req.url()).pathname;
        if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method()) && path.startsWith('/api/') && path !== '/api/desktop/access')
          changes.push([req.method(), path]);
      });
      const taken = new Set();
      server = await startServer(sb, taken);
      if (process.env.COMPOSE_PACKAGED_UI !== '1') ui = await startCockpit(sb, server, taken);
      await page.setViewportSize({ width, height: width === 320 ? 720 : 844 });
      await page.goto((ui ?? server).base + '/?view=first');
      const paths = await enter(page);
      const search = paths.getByLabel('Find path target');
      if (width === 1280) {
        await search.fill('prepare scene');
        const match = paths.getByRole('button', { name: /two:CLIP-9 Prepare scene 9$/ });
        await expect(match).toHaveCount(0);
        await btn(paths, 'Show more').click();
        await match.focus();
        const offset = await paths.locator('.lp-list').evaluate(node => node.scrollTop);
        expect(offset).toBeGreaterThan(0);
        await match.press('Enter');
        await expect(paths.locator('.lp-chart')).toContainText('Prepare scene 9');
        await page.goBack();
        await expect(match).toBeFocused();
        await expect(match).toBeInViewport();
        expect(await paths.locator('.lp-list').evaluate(node => node.scrollTop)).toBe(offset);
      }
      await search.fill('regional exports');
      const result = paths.getByRole('button', { name: /one:EXPORT-4 Regional exports/ });
      await result.press('Enter');
      const chart = paths.locator('.lp-chart');
      await expect(chart.getByText('3 remaining steps')).toBeVisible();
      await expect(chart.getByText('4 items', { exact: true })).toBeVisible();
      await checkChart(chart, width);
      await page.goBack();
      await expect(search).toHaveValue('regional exports');
      await expect(result).toBeFocused();
      await result.press('Enter');
      await page.reload();
      await expect(chart.getByText(target, { exact: true }).first()).toBeVisible();
      await btn(chart, 'Critical only').click();
      await expect(chart.locator('.lp-card')).toHaveCount(3);
      await expect(chart).not.toContainText(wording);
      await btn(chart, 'Critical only').click();
      await btn(chart, 'Rows').click();
      const rows = chart.locator('.lp-rows');
      await expect(rows.getByText('Depends on one:EXPORT-3, one:EXPORT-2')).toBeVisible();
      await expect(rows.getByText('Depends on one:EXPORT-1', { exact: true })).toBeVisible();
      // Reading the target search again can leave the view switch visible
      // while the chart itself falls below the fold.
      if (width === 390) {
        await search.evaluate(el => el.scrollIntoView({ block: 'center' }));
        await expect(btn(chart, 'Diagram')).toBeInViewport();
      }
      await btn(chart, 'Diagram').click();
      await checkChart(chart, width);
      const before = page.url();
      await page.getByTestId('sub-tab-roadmap-map').click();
      await expect(page.getByTestId('sub-tab-roadmap-map')).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('.rr .net-scroll')).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(before);
      await expect(page.getByTestId('room-name')).toHaveText('Parallel paths');
      await expect(chart.getByText('3 remaining steps')).toBeVisible();
      verifyPlan();
      expect({ errors, changes }).toEqual({ errors: [], changes: [] });
    } finally {
      stopAll(ui?.child, server?.child);
      sb.remove();
    }
  });
}
