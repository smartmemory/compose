// R04 and R05. Exercise one real project, the packaged reader and its persisted feature log.
import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startCockpit, startServer, stopAll } from '../scripts/flows/flow-env.mjs';
import { VisionStore } from '../server/vision-store.js';
import { waveProject } from '../test/helpers/wave-project.js';

const button = (root, name) => root.getByRole('button', { name, exact: true });
const pathTo = (root, code) => root.getByRole('group', { name: 'Path to ' + code, exact: true });
const field = (root, label) => ['From', 'Through'].includes(label) ? root.getByLabel(label, { exact: true })
  : root.getByRole('combobox', { name: label, exact: true });

function prepare({ root, change }) {
  // Five shared minutes plus twenty for the API. The app still needs an outside dependency and an estimate.
  change('BASE-1', { release: 'hold' });
  change('APP-1', {}, { depends_on: ['BASE-1', 'VENDOR-1'], planningFactors: undefined });
  change('SHIP-1', {}, { depends_on: [] });
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ workspaceId: 'test-waves', version: 2,
    paths: { roadmap: 'ROADMAP.md' }, capabilities: { stratum: false, lifecycle: false, guard: false } }));
  mkdirSync(join(root, '.compose/data'), { recursive: true });
  // The service accepts approval gates before a tracker item exists. Only the open one is unplaced.
  const store = new VisionStore(join(root, '.compose/data'));
  for (const status of ['pending', 'resolved']) store.createGate({
    id: 'test-unlinked-' + status, flowId: 'test-' + status, stepId: 'review', round: 1, status,
    itemId: null, summary: 'Independent review ' + status, createdAt: new Date().toISOString(),
  });
  const log = join(root, '.compose/data/feature-events.jsonl');
  writeFileSync(log, [['01', 'APP-1'], ['02', 'APP-1'], ['02', 'API-1'], ['03', 'APP-1']].map(([day, code], i) =>
    JSON.stringify({ ts: new Date(2026, 11, Number(day), 10, i).toISOString(), code, tool: 'set_feature_priority',
      from: 'P' + (i + 1), to: 'P' + i })).join('\n') + '\n');
  const files = [join(root, 'ROADMAP.md'), log, ...['BASE-1', 'APP-1', 'API-1', 'SHIP-1', 'FREE-1'].map(id =>
    join(root, 'docs/features', id, 'feature.json'))];
  return () => files.map(file => readFileSync(file, 'utf8'));
}

// A tall panel can be clipped by the reader's own scroll area. Verify the selected result is actually reachable.
async function inspect(page, info, panel, result, name) {
  await expect.poll(() => panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await result.scrollIntoViewIfNeeded();
  await expect(result).toBeInViewport({ ratio: 0.95 });
  await page.screenshot({ path: info.outputPath(name + '.png') });
}

async function compare(page, info) {
  await button(page, 'Compare two targets').click();
  const panel = page.getByRole('region', { name: 'Compare two targets' });
  for (const [label, code] of [['First target', 'API-1'], ['Second target', 'APP-1']]) {
    await field(panel, label).fill(code);
    await field(panel, label).press('Enter');
  }
  await button(panel, 'Estimated effort').click();
  await expect(panel.getByRole('group', { name: /Shared, counted once/ }).getByRole('button')).toHaveCount(1);
  await expect(panel.getByRole('group', { name: /Shared, counted once/ })).toContainText('BASE-1');
  await expect(pathTo(panel, 'API-1')).toContainText('25 min');
  await expect(pathTo(panel, 'APP-1')).toContainText('Unknown');
  await expect(pathTo(panel, 'APP-1')).toContainText('1 estimate missing');
  await expect(pathTo(panel, 'APP-1')).toContainText('1 prerequisite is not in this plan');
  await expect(panel).toContainText('Both targets, one after another: At least 25 min');
  await expect(pathTo(panel, 'APP-1')).toContainText('VENDOR-1');
  await inspect(page, info, panel, pathTo(panel, 'APP-1'), 'compare');
  await page.reload();
  await expect(panel).toContainText('At least 25 min');
  await button(panel, 'Close comparison').click();
}

async function simulate(page, info, recover, failedSource) {
  await button(page, 'Try a decision').click();
  const panel = page.getByRole('region', { name: 'If a decision were taken' });
  await field(panel, 'Open decision').selectOption({ label: 'BASE-1 · Release hold' });
  await expect(pathTo(panel, 'API-1')).toContainText('2 of 2 items wait');
  await button(panel, 'Assume it is decided').click();
  await expect(panel).toContainText('The decision itself stays open');
  await expect(panel.getByText('Reading open decisions…')).toHaveCount(0);
  if (recover) {
    await expect(panel).toContainText(failedSource + ' could not be read');
    await expect(pathTo(panel, 'API-1')).toContainText('Decision list incomplete');
    await expect(panel.getByRole('checkbox', { name: /No work of its own/ })).toHaveCount(0);
    await expect(panel).not.toContainText('Assumed clear');
    recover();
    await page.reload();
    await expect(panel).toContainText('The decision itself stays open');
  }
  await expect(panel).toContainText('1 more open decision names no open item of this plan');
  await expect(panel).not.toContainText('Approvals could not be read');
  await expect(pathTo(panel, 'API-1')).toContainText('Assumed clear');
  await inspect(page, info, panel, pathTo(panel, 'APP-1'), 'simulation');
  await expect(pathTo(panel, 'APP-1')).not.toContainText('Assumed clear');
  await expect(pathTo(panel, 'APP-1')).toContainText('VENDOR-1');
  const affected = panel.getByRole('region', { name: 'Affected work' });
  await expect(affected.getByRole('button', { name: /APP-1/ })).not.toContainText('Assumed clear');
  await expect(affected.getByRole('button', { name: /API-1/ })).toContainText('Assumed clear');
  await button(panel, 'Return to the recorded plan').click();
  await expect(pathTo(panel, 'API-1')).toContainText('2 of 2 items wait');
  await expect(panel).not.toContainText('Assumed clear');
}

async function history(page, info) {
  const section = page.getByRole('region', { name: 'Roadmap reader' });
  const mobile = field(section, 'Roadmap view');
  if (await mobile.isVisible()) await mobile.selectOption('history');
  else await button(section.getByRole('navigation', { name: 'Plan views' }), 'History').click();
  const filters = section.getByRole('group', { name: 'History filters' });
  await field(filters, 'From').fill('2026-12-02');
  await field(filters, 'Through').fill('2026-12-03');
  await field(filters, 'Current group').selectOption('Unplaced');
  await field(filters, 'Feature').selectOption('APP-1');
  const changes = section.locator('.rr-event');
  await expect(changes).toHaveCount(2);
  await changes.last().click();
  const key = await changes.last().getAttribute('data-rm');
  const saved = () => Object.fromEntries(new URL(page.url()).searchParams);
  const query = { rm_tab: 'history', rm_since: '2026-12-02', rm_until: '2026-12-03',
    rm_feature: 'APP-1', rm_group: 'Unplaced', rm_event: key };
  expect(saved()).toMatchObject(query);
  const restored = async () => {
    await expect(changes).toHaveCount(2);
    expect(saved()).toMatchObject(query);
    await expect(field(filters, 'Current group')).toHaveValue(query.rm_group);
    await expect(field(filters, 'Feature')).toHaveValue(query.rm_feature);
    await expect(changes.last()).toHaveAttribute('aria-pressed', 'true');
    await expect(changes.last()).toHaveAttribute('data-rm', key);
  };
  await page.reload();
  await restored();
  await expect(section.locator('.rr-change')).toContainText('Priority: P1');
  await inspect(page, info, section, changes.last(), 'history');
  await button(section, 'Open APP-1').scrollIntoViewIfNeeded();
  await expect(button(section, 'Open APP-1')).toBeInViewport();
  await button(section, 'Open APP-1').click();
  await expect(page).toHaveURL(/rm_tab=list/);
  await page.goBack();
  await restored();
}

for (const width of [1280, 390, 320]) {
  test('compare targets, simulate one decision and return to a filtered change at ' + width, async ({ page }, info) => {
    const sb = makeSandbox('test-comparison');
    const errors = [], writes = [], desktopChecks = [];
    let project, server, dev;
    try {
      project = waveProject();
      sb.ws = project.root;
      const state = prepare(project), before = state();
      const ports = new Set();
      const queue = join(sb.work, 'owner-queue.jsonl');
      const readable = () => writeFileSync(queue, '');
      if (width !== 320) readable();
      // A successful HTTP read can still report an invalid configuration. Repair only this disposable fixture.
      const config = join(project.root, '.compose/initiative-graph.json');
      if (width === 390) writeFileSync(config, '{invalid', { flag: 'wx' });
      const recover = width === 390 ? () => unlinkSync(config) : width === 320 ? readable : null;
      const previous = process.env.COMPOSE_OWNER_QUEUE_FILE;
      try {
        process.env.COMPOSE_OWNER_QUEUE_FILE = queue;
        server = await startServer(sb, ports);
      } finally {
        if (previous === undefined) delete process.env.COMPOSE_OWNER_QUEUE_FILE;
        else process.env.COMPOSE_OWNER_QUEUE_FILE = previous;
      }
      if (process.env.COMPOSE_PACKAGED_UI !== '1') dev = await startCockpit(sb, server, ports);
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => {
        const path = new URL(request.url()).pathname;
        // Opening a local page checks desktop access with one empty POST (server/desktop-access.js).
        if (path === '/api/desktop/access' && request.method() === 'POST') {
          desktopChecks.push(request.postData());
          return;
        }
        if (path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method()))
          writes.push(request.method() + ' ' + path);
      });
      page.setDefaultTimeout(10000);
      await page.setViewportSize({ width, height: 844 });
      await page.goto((dev || server).base + '/?view=roadmap-map&rm=test-waves&rm_tab=lanes');
      await compare(page, info);
      await simulate(page, info, recover, width === 390 ? 'Owner entries of initiatives' : 'Questions to the owner');
      await history(page, info);
      expect(readFileSync(queue, 'utf8')).toEqual('');
      expect(writes).toEqual([]);
      expect(desktopChecks).toEqual(Array(recover ? 4 : 3).fill(null));
      expect(errors).toEqual([]);
      expect(state()).toEqual(before);
    } finally {
      stopAll(dev?.child, server?.child);
      project?.close();
      sb.remove();
    }
  });
}
