// Reach the existing start review from a record. A real claim also guards each
// local feature in case a regression sends a start before a person confirms.
import { test, expect } from '@playwright/test';
import { project, git, put } from '../test/helpers/build-work.js';
import { makeSandbox, startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';
import { claimBuildStart } from '../lib/build-start-claim.js';

const button = (root, name) => root.getByRole('button', { name, exact: true });
const code = 'EXPORT-1';
const title = 'Download an order summary';
const plan = 'Include the invoice number and order total.';
const records = [
  [code, title, 'PLANNED'],
  ['EXPORT-2', 'Send the download by email', 'PLANNED', [code]],
  ['EXPORT-3', 'Print a packing slip', 'PARKED'],
];

function setup(root, multi, clean) {
  const save = (file, value) => put(root, file, JSON.stringify(value));
  save('.compose/compose.json', { version: 2, workspaceId: 'test-shop', paths: { roadmap: 'ROADMAP.md', features: 'docs/features' },
    capabilities: { stratum: false, lifecycle: false, guard: false } });
  if (multi) {
    const products = ['orders', 'studio'].map(id => ({ id, name: id, root: id }));
    save('.compose/roadmap-portfolio.json', { version: 1, products });
    for (const { id } of products) save(id + '/docs/features/' + code + '/feature.json', {
      code, description: id === 'orders' ? title : 'Export an audio mix', level: 'feature', links: [], status: 'PLANNED',
    });
  } else {
    put(root, 'ROADMAP.md', ['# Roadmap', '', '## Phase 1: Store', '', '| # | Feature | Item | Status |', '|---|---|---|---|',
      ...records.map(([id, description, status], i) => '| ' + (i + 1) + ' | ' + id + ' | ' + description + ' | ' + status + ' |'), ''].join('\n'));
    for (const [id, description, status, needs = []] of records) {
      save('docs/features/' + id + '/feature.json', { code: id, description, status, depends_on: needs });
    }
    put(root, 'docs/features/' + code + '/plan.md', '# Download\n\n' + plan);
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'Prepare the order summary');
  for (const [id] of records) clean.unshift(claimBuildStart(root, id, 'feature'));
}

async function fromMonitor(page, width, multi, read) {
  const sb = makeSandbox('test-monitor-feature-review'), clean = [], taken = new Set();
  const errors = [], sent = [], checks = [];
  let server, ui;
  try {
    sb.ws = project({ after: fn => clean.unshift(fn) });
    setup(sb.ws, multi, clean);
    const head = git(sb.ws, 'rev-parse', 'HEAD');
    server = await startServer(sb, taken);
    if (process.env.COMPOSE_PACKAGED_UI !== '1') ui = await startCockpit(sb, server, taken);
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', req => {
      const { pathname, searchParams } = new URL(req.url());
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method()) && /^\/api\/(build|roadmap)/.test(pathname)) sent.push(pathname);
      if (pathname === '/api/build/feature-check') checks.push([req.headers()['x-compose-workspace-id'], Object.fromEntries(searchParams)]);
    });
    page.setDefaultTimeout(10000);
    await page.setViewportSize({ width, height: 844 });
    await page.goto((ui ?? server).base + '/?view=first');
    const tab = button(page.getByRole('navigation', { name: 'Lifecycle' }), 'Roadmap');
    await expect(button(page, 'Monitor').first()).toBeVisible({ timeout: 30000 });
    if (!await tab.isVisible()) await button(page, 'Navigation').click();
    await tab.click();
    await page.getByTestId('sub-tab-tree').click();
    const list = page.getByRole('region', { name: 'Roadmap reader' });
    const feature = list.getByRole('complementary', { name: 'Feature detail' });
    const select = async id => {
      const record = list.locator('.rr-record[data-rm="' + id + '"]');
      await record.click();
      await expect(record).toHaveAttribute('aria-pressed', 'true');
      await expect(feature).toContainText(id);
    };
    await read({ list, feature, select, checks });
    expect(await list.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(sent).toEqual([]);
    expect(errors).toEqual([]);
    expect(git(sb.ws, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(sb.ws, 'status', '--porcelain', '--untracked-files=no')).toBe('');
  } finally {
    stopAll(ui?.child, server?.child);
    clean.forEach(fn => fn());
    sb.remove();
  }
}

for (const width of [1280, 390, 320]) test('review a local build and its hold without leaving the feature at ' + width, async ({ page }) => {
  await fromMonitor(page, width, false, async ({ list, feature, select, checks }) => {
    await select(code);
    await expect(feature).toContainText(title);
    const review = button(feature, 'Review build');
    const address = page.url();
    await expect(review).toBeInViewport();
    expect(checks).toEqual([]);
    await review.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Start EXPORT-1?' });
    await expect(dialog).toContainText(plan);
    await expect(dialog.getByTestId('start-copy')).toContainText('Prepare the order summary');
    await expect(button(dialog, 'Confirm start')).toBeEnabled();
    const copy = dialog.getByTestId('start-copy');
    await expect(copy.getByText('Private copy', { exact: false }).first()).toBeVisible();
    const explanation = copy.locator('details');
    await expect(explanation).toHaveJSProperty('open', false);
    await explanation.locator('summary').press('Enter');
    await expect(explanation.getByText(/Ports, databases/)).toBeVisible();
    await explanation.locator('summary').press('Enter');
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await button(dialog, 'Cancel').click();
    await expect(review).toBeFocused();
    expect(page.url()).toBe(address);
    await select('EXPORT-2');
    await review.click();
    const held = page.getByRole('dialog', { name: 'Start EXPORT-2?' });
    await expect(held.getByRole('alert')).toContainText(code);
    await expect(button(held, 'Confirm start')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(review).toBeFocused();
    await expect(list.locator('.rr-record[aria-pressed=true]')).toContainText('EXPORT-2');
    const heldAddress = page.url();
    await review.click();
    const cause = button(held, 'Open EXPORT-1 · ' + title);
    await cause.press('Enter');
    await expect(held).toHaveCount(0);
    await expect(feature).toBeFocused();
    await expect(feature.getByRole('heading', { name: title })).toBeVisible();
    await page.goBack();
    await expect(review).toBeFocused();
    await expect(list.locator('.rr-record[aria-pressed=true]')).toContainText('EXPORT-2');
    expect(page.url()).toBe(heldAddress);
    await select('EXPORT-3');
    await expect(review).toHaveCount(0);
    expect(checks).toEqual([code, 'EXPORT-2', 'EXPORT-2'].map(featureCode => ['test-shop', { featureCode, mode: 'feature', evidence: '1' }]));
  });
});

test('two projects share a short code, controls keep the exact selection and back returns to it', async ({ page }) => {
  await fromMonitor(page, 390, true, async ({ list, feature, select, checks }) => {
    const query = list.getByRole('searchbox', { name: 'Search roadmap' });
    await query.fill(code);
    await expect(list.locator('.rr-record')).toHaveCount(2);
    for (const project of ['studio', 'orders']) {
      const id = project + ':' + code;
      await select(id);
      await expect(button(feature, 'Review build')).toHaveCount(0);
      const selected = page.getByTestId('selected-chip');
      await expect(selected).toContainText(id);
      const control = button(feature, 'Work controls');
      const address = page.url();
      await control.click();
      await expect(list.getByRole('region', { name: 'Start a filed unit' })).toBeVisible();
      await expect(list.getByText(id + ' · ' + (project === 'studio' ? 'Export an audio mix' : title), { exact: true })).toBeVisible();
      await expect(selected).toContainText(id);
      const params = new URL(page.url()).searchParams;
      expect(params.get('rm_project')).toBe(project);
      expect(params.get('rm_watch')).toBe(id);
      await page.goBack();
      await expect(control).toBeFocused();
      await expect(selected).toContainText(id);
      await expect(query).toHaveValue(code);
      expect(page.url()).toBe(address);
    }
    expect(checks).toEqual([]);
  });
});
