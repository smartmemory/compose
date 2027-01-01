// R04 and R05. The same two products and five real feature files drive both
// the comparison and the decision preview. Neither exercise changes the plan.
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { recordFaults } from '../lib/roadmap-model.js';
import { makeSandbox, startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';

const button = (root, name) => root.getByRole('button', { name, exact: true });
const group = (root, name) => root.getByRole('group', { name, exact: true });
const region = (root, name) => root.getByRole('region', { name, exact: true });
const project = 'reports';
const other = 'storage';
function plan(ws) {
  const originals = new Map();
  const save = (file, data) => {
    const raw = JSON.stringify(data);
    writeFileSync(file, raw);
    originals.set(file, raw);
  };
  const products = [project, other].map(id => ({ id, root: id, name: id === other ? 'Storage' : 'Reports' }));
  save(join(ws, '.compose/roadmap-portfolio.json'), { version: 1, products });
  function add(id, code, description, minutes, needs = [], status = 'PLANNED', hold = false) {
    const dir = join(ws, id, 'docs/features', code);
    mkdirSync(dir, { recursive: true });
    const links = needs.map(([to_project, to_code]) => ({ kind: 'depends_on', to_project, to_code }));
    const planningFactors = { version: 1, ...(minutes != null && { remainingMinutes: minutes }), ...(hold && { release: 'hold' }) };
    const record = { code, description, status, level: 'feature', links, ...((hold || minutes != null) && { planningFactors }) };
    expect(recordFaults(record)).toEqual([]);
    save(join(dir, 'feature.json'), record);
  }
  add(other, 'STORE-1', 'Choose storage region', 20, [], 'PLANNED', true);
  add(other, 'STORE-2', 'Verify retention policy', null, [], 'BLOCKED');
  add(project, 'REP-1', 'Translate the headings', 10);
  add(project, 'REP-2', 'Monthly summary', 15, [[other, 'STORE-1'], [project, 'REP-1']]);
  add(project, 'REP-3', 'Annual statement', 5, [[other, 'STORE-1'], [other, 'STORE-2']]);
  return () => {
    for (const [file, text] of originals) expect(readFileSync(file, 'utf8')).toBe(text);
  };
}

async function compare(paths, page) {
  await button(paths, 'Compare two targets').click();
  const panel = region(paths, 'Compare two targets');
  await expect(panel.getByLabel('First target')).toHaveValue('reports:REP-2');
  const second = panel.getByLabel('Second target');
  await second.fill('reports:REP-3');
  await second.press('Enter');
  await button(panel, 'Estimated effort').click();
  await expect(group(panel, 'Shared, counted once').locator('button[data-item]')).toHaveCount(1);
  await expect(group(panel, 'Shared, counted once')).toContainText('Choose storage region');
  await expect(group(panel, 'Shared, counted once')).toContainText('Release hold');
  await expect(group(panel, 'Only REP-3')).toContainText('No estimate');
  await expect(group(panel, 'Path to REP-2')).toContainText('35 min');
  await expect(group(panel, 'Path to REP-2')).toContainText('45 min');
  await expect(group(panel, 'Path to REP-3')).toContainText('Unknown');
  await expect(panel).toContainText('5 different items remain');
  await expect(panel).toContainText('Both targets, one after another: At least 50 min');
  await page.reload();
  await expect(second).toHaveValue('reports:REP-3');
  await expect(panel).toContainText('At least 50 min');
  await button(panel, 'Close comparison').click();
}

async function simulate(paths, page) {
  await button(paths, 'Try a decision').click();
  const panel = region(paths, 'If a decision were taken');
  const decision = panel.getByLabel('Open decision');
  await decision.selectOption('release:storage:STORE-1');
  const monthly = group(panel, 'Path to REP-2');
  const annual = group(panel, 'Path to REP-3');
  await expect(monthly).toContainText('2 of 3 items wait');
  await expect(annual).toContainText('3 of 3 items wait');
  await button(panel, 'Assume it is decided').click();
  await expect(monthly).toContainText('Assumed clear');
  await expect(annual).toContainText('Still waits for');
  await expect(annual).toContainText('STORE-2');
  await expect(annual).not.toContainText('Assumed clear');
  await expect(panel).toContainText('does not shorten the work or authorize a start');
  await expect(paths.locator('.lp-chart')).toContainText('Recorded plan');
  await expect(region(paths, 'Selected step')).toContainText('Waits for STORE-1, which is on release hold');
  await page.reload();
  await expect(panel).toContainText('The decision itself stays open');
  await expect(monthly).toContainText('Assumed clear');
  await expect(annual).toContainText('Recorded as blocked');
  await button(panel, 'Return to the recorded plan').click();
  await expect(monthly).toContainText('2 of 3 items wait');
  await expect(annual).toContainText('3 of 3 items wait');
  await button(panel, 'Close').click();
}

for (const width of [1280, 390, 320]) {
  test('compare shared work once and keep an outside blocker during a decision preview at ' + width, async ({ page }) => {
    const sb = makeSandbox('test-compose-targets');
    let server, ui;
    const errors = [], writes = [];
    try {
      const verify = plan(sb.ws);
      const taken = new Set();
      // This case needs a verified empty owner queue. The companion comparison exercises an unreadable one.
      const queue = join(sb.work, 'owner-queue.jsonl');
      writeFileSync(queue, '', { flag: 'wx' });
      const prior = process.env.COMPOSE_OWNER_QUEUE_FILE;
      try {
        process.env.COMPOSE_OWNER_QUEUE_FILE = queue;
        server = await startServer(sb, taken);
      } finally {
        if (prior === undefined) delete process.env.COMPOSE_OWNER_QUEUE_FILE;
        else process.env.COMPOSE_OWNER_QUEUE_FILE = prior;
      }
      const owner = await page.request.get(server.base + '/api/fleet/owner-gates');
      expect(await owner.json()).toMatchObject({ count: 0, gates: [] });
      if (process.env.COMPOSE_PACKAGED_UI !== '1') ui = await startCockpit(sb, server, taken);
      page.on('pageerror', e => errors.push(e.message));
      page.on('request', r => {
        const path = new URL(r.url()).pathname;
        if (path.startsWith('/api/') && path !== '/api/desktop/access' && !['GET', 'HEAD', 'OPTIONS'].includes(r.method())) {
          writes.push([r.method(), path]);
        }
      });
      await page.setViewportSize({ width, height: 844 });
      await page.goto((ui ?? server).base + '/?view=roadmap-map');
      const reader = region(page, 'Roadmap reader');
      await expect(reader).toBeVisible({ timeout: 30000 });
      const view = reader.getByLabel('Roadmap view', { exact: true });
      if (await view.isVisible()) await view.selectOption('lanes');
      else await button(reader, 'Parallel paths').click();
      const paths = region(reader, 'Parallel paths');
      await paths.getByLabel('Find path target').fill('Monthly summary');
      await paths.getByRole('button', { name: /reports:REP-2 Monthly summary/ }).click();
      await compare(paths, page);
      await simulate(paths, page);
      const chart = paths.locator('.lp-chart');
      await expect(chart.locator('[data-rm="lane-storage:STORE-1"]')).toContainText('Release hold');
      await expect(chart.locator('[data-rm="lane-reports:REP-2"]')).toContainText('Release hold');
      await expect(chart.locator('[data-rm="lane-reports:REP-1"]')).not.toContainText('Release hold');
      await expect(chart).toContainText('2 on or behind a release hold');
      await button(paths, 'Preview target waves').click();
      const waves = reader.getByLabel('Proposed execution waves');
      await expect(waves).toContainText('Translate the headings');
      await expect(waves).not.toContainText(/Choose storage region|Monthly summary/);
      const held = reader.locator('details').filter({ hasText: 'left out of the waves' });
      await expect(held).toContainText('2 on or behind a release hold');
      await held.locator('summary').click();
      await expect(held.getByText('On release hold', { exact: true })).toBeVisible();
      await expect(held).toContainText('Waits for STORE-1, which is on release hold');
      verify();
      expect(readFileSync(queue, 'utf8')).toBe('');
      expect({ errors, writes }).toEqual({ errors: [], writes: [] });
    } finally {
      stopAll(ui?.child, server?.child);
      sb.remove();
    }
  });
}
