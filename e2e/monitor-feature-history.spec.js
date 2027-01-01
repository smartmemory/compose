// T07. Inspect dated edits on a real roadmap. The reader must neither rewrite
// the files nor silently open the same feature code from a different project.
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitSync, initSandboxRepo } from '../test/helpers/git-sandbox.js';
import { makeSandbox, startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';

const name = 'orders:EXPORT-1';
const before = 'Account download available December 18';
const after = 'Account download available January 8';
const dated = day => '2026-12-' + day + 'T08:20:00Z';
function datedPlan(root) {
  const { git } = initSandboxRepo(root);
  const products = ['orders', 'studio'].map(id => ({ id, name: id, root: id }));
  const file = (project, code) => join(root, project, 'docs/features', code, 'feature.json');
  function feature(project, code, description, fields = {}) {
    mkdirSync(join(root, project, 'docs/features', code), { recursive: true });
    writeFileSync(file(project, code), JSON.stringify({ code, description, level: 'feature', links: [], status: 'PLANNED', ...fields }));
  }
  function save(day, message) {
    git('add', '.compose/roadmap-portfolio.json', 'orders/docs/features', 'studio/docs/features');
    gitSync(root, ['commit', '-qm', message], { env: { GIT_AUTHOR_DATE: dated(day), GIT_COMMITTER_DATE: dated(day) } });
  }
  writeFileSync(join(root, '.compose/roadmap-portfolio.json'), JSON.stringify({ version: 1, products }));
  feature('orders', 'REPORTS', 'Customer reports', { level: 'initiative' });
  feature('orders', 'EXPORT-1', before, { parent: 'REPORTS' });
  feature('studio', 'EXPORT-1', 'Mix audio');
  save('01', 'Initial plan');
  const active = { parent: 'REPORTS', status: 'IN_PROGRESS' };
  feature('orders', 'EXPORT-1', before, active);
  save('07', 'Start writing the download');
  feature('orders', 'EXPORT-1', after, active);
  save('09', 'Allow three weeks for checking totals');
  feature('studio', 'EXPORT-1', 'Mix and publish audio');
  save('10', 'Include publishing');
  const head = git('rev-parse', 'HEAD');
  const snapshot = readFileSync(file('orders', 'EXPORT-1'), 'utf8');
  return () => {
    expect(git('rev-parse', 'HEAD')).toBe(head);
    expect(git('status', '--porcelain', '--untracked-files=no')).toBe('');
    expect(readFileSync(file('orders', 'EXPORT-1'), 'utf8')).toBe(snapshot);
  };
}

for (const width of [1280, 390, 320]) test('read a dated feature change and return to the same group at ' + width, async ({ page }) => {
  const sb = makeSandbox('test-monitor-feature-history');
  const taken = new Set(), errors = [], writes = [];
  let server, ui;
  try {
    const unchanged = datedPlan(sb.ws);
    server = await startServer(sb, taken);
    if (process.env.COMPOSE_PACKAGED_UI !== '1') ui = await startCockpit(sb, server, taken);
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', req => {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method()) && new URL(req.url()).pathname.startsWith('/api/roadmap')) writes.push(req.url());
    });
    await page.setViewportSize({ width, height: 844 });
    await page.goto((ui ?? server).base + '/?view=first');
    const tab = page.getByRole('navigation', { name: 'Lifecycle' }).getByRole('button', { name: 'History', exact: true });
    await expect(page.getByRole('button', { name: 'Monitor', exact: true }).first()).toBeVisible({ timeout: 30000 });
    if (!await tab.isVisible()) await page.getByRole('button', { name: 'Navigation', exact: true }).click();
    await tab.click();
    const root = page.locator('.rr');
    const filters = root.getByRole('group', { name: 'History filters' });
    const group = filters.getByRole('combobox', { name: 'Current group' });
    const feature = filters.getByRole('combobox', { name: 'Feature', exact: true });
    const events = root.locator('.rr-event');
    await expect(events).toHaveCount(3);
    await expect(feature.locator('option[value="studio:EXPORT-1"]')).toContainText('Mix and publish audio');
    await feature.selectOption(name);
    await expect(feature.locator('option:checked')).toHaveText(after + ' · ' + name);
    await group.selectOption({ label: 'Customer reports' });
    await expect(events).toHaveCount(2);
    await expect(events).toContainText(['Title changed', 'Status changed']);
    const date = await page.evaluate(ts => new Date(ts).toLocaleDateString('sv-SE'), dated('09'));
    for (const label of ['From', 'Through']) await filters.getByLabel(label, { exact: true }).fill(date);
    await expect(events).toHaveCount(1);
    await expect(filters.getByRole('status')).toHaveText('1 change');
    expect(Date.parse(await events.locator('time').getAttribute('datetime'))).toBe(Date.parse(dated('09')));
    await events.press('Enter');
    const detail = root.locator('.rr-change');
    await expect(detail).toBeFocused();
    const route = () => new URL(page.url()).searchParams.toString();
    const receipt = route();
    await page.reload();
    await expect(detail).toContainText('BeforeTitle: ' + before + 'AfterTitle: ' + after);
    await detail.getByText('Author and recorded context').click();
    await expect(detail).toContainText('Allow three weeks for checking totals');
    const open = detail.getByRole('button', { name: 'Open ' + name });
    await open.press('Enter');
    await expect.poll(() => new URL(page.url()).searchParams.get('rm_tab')).toBe('list');
    expect(new URL(page.url()).searchParams.get('rm_item')).toBe(name);
    await page.goBack();
    await expect.poll(route).toBe(receipt);
    await expect(group.locator('option:checked')).toHaveText('Customer reports');
    await expect(feature).toHaveValue(name);
    await expect(open).toBeFocused();
    await expect(events).toHaveAttribute('aria-pressed', 'true');
    if (width < 500) {
      await detail.getByRole('button', { name: 'Return to timeline' }).click();
      await expect(events).toBeFocused();
    }
    expect(await root.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    unchanged();
    expect(errors).toEqual([]);
    expect(writes).toEqual([]);
  } finally {
    stopAll(ui?.child, server?.child);
    sb.remove();
  }
});
