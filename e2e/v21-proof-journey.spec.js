// The first demonstration as one walk: what the numbers describe, one blocked attempt, its answer, a restart, and the
// same item in Dependencies and Replay. Compose and SmartMemory both have work named OUT-1, Forge has no roadmap folder.
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { project, unit, format } from './decision-project.mjs';
import { shot, watchWrites } from './v21-proof.mjs';
import { createWorkController } from '../lib/work-control.js';
import { digest } from '../lib/work-contracts.js';

test.setTimeout(150000);
const save = (path, value) => writeFileSync(path, JSON.stringify(value));
const ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();

function roadmap(ws) {
  const products = [['compose', 'Compose'], ['smartmemory', 'SmartMemory'], ['forge', 'Forge']]
    .map(([id, name]) => ({ id, name, root: id }));
  save(join(ws, '.compose/roadmap-portfolio.json'), { version: 1, products });
  const item = (product, code, description, needs = []) => {
    const dir = join(ws, product, 'docs/features', code);
    mkdirSync(dir, { recursive: true });
    save(join(dir, 'feature.json'), { code, description, level: 'feature', status: 'PLANNED',
      links: needs.map(to_code => ({ kind: 'depends_on', to_code })) });
  };
  item('compose', 'OUT-1', 'Export account balances');
  item('compose', 'CHECK-2', 'Review the export');
  item('compose', 'NOTES-3', 'Release notes', ['OUT-1', 'CHECK-2']);
  item('compose', 'HELLO-4', 'Welcome page');
  item('smartmemory', 'OUT-1', 'Recall across notes');
  item('smartmemory', 'NOTES-3', 'Recall guide', ['OUT-1']);
}

const units = {
  [unit]: { title: 'Export account balances', feature: 'compose:OUT-1', state: 'held', held_reason: 'Choose a format.', dispatched_at: ago(5), held_at: ago(2) },
  'TEST-CHECK-1': { title: 'Review the export', feature: 'compose:CHECK-2', state: 'blocked', held_reason: 'Team follow-up on the totals.', dispatched_at: ago(5), held_at: ago(2) },
  'TEST-HELLO-1': { title: 'Write the welcome page', feature: 'compose:HELLO-4', state: 'building', dispatched_at: ago(4) },
  'TEST-RECALL-1': { title: 'Recall across notes', feature: 'smartmemory:OUT-1', state: 'landed', dispatched_at: ago(9), landed_at: ago(3) },
  'TEST-GUIDE-1': { title: 'Write the recall guide', feature: 'smartmemory:NOTES-3', state: 'building', dispatched_at: ago(4) },
};
/** The handoff of the same attempt, written by the real assignment commands: sent and delivered, never accepted. */
function handoff(ws) {
  const dir = join(ws, '.compose/data/work-control'), config = join(ws, '.compose/compose.json');
  mkdirSync(dir, { recursive: true });
  save(config, { ...JSON.parse(readFileSync(config, 'utf8')), project: { name: 'app', lanes: [], modules: [] } });
  const policy = { controller: 'compose', workspace: 'ws', project: 'app', policyRevision: 'v1', maxMinutes: 60, participants: {
    author: { routeRevision: 'r', roles: ['request', 'verify'] }, reviewer: { routeRevision: 'r', roles: ['review'] } } };
  save(join(dir, 'policy.json'), policy);
  writeFileSync(join(ws, 'brief.md'), 'The export brief');
  const step = (minutes, actor, change) => {
    const controller = createWorkController({ root: ws, policy, actor, clock: () => new Date(ago(minutes)) });
    controller.execute({ attempt: { assignment: 'export', revision: 1, attempt: 'attempt-2' }, change,
      context: { subject: { workspace: 'ws', project: 'app', work: unit }, request: 'export-request', actor,
        baseVersion: controller.status(unit).version, idempotencyKey: change.op } });
  };
  step(4, 'author', { op: 'offer', participant: 'reviewer', permission: 'review', returnTo: 'author', acceptBy: ago(-30),
    criteria: ['A receipt'], deliverable: 'Review the export', input: { locator: 'brief.md', sha256: digest('The export brief') },
    plan: null, routeRevision: 'r', policyRevision: 'v1', workflowRevision: 'w' });
  step(3, 'compose', { op: 'delivered', transportReceipt: 'test-delivery' });
}
function prepare(files, { broken = false } = {}) {
  roadmap(files.ws);
  save(join(files.ops, 'queues/exports-units.json'), { units });
  if (broken) writeFileSync(join(files.ops, 'queues/audit-units.json'), '{');
  handoff(files.ws);
  files.add(format);
}


const monitor = page => page.getByRole('region', { name: 'Project activity' });
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const card = (page, name) => monitor(page).getByRole('group', { name: name + ' / ' + name });
/** How far the page around the element is scrolled, whichever box does the scrolling. */
const scrolled = target => target.evaluate(el => { let sum = window.scrollY; for (let up = el; up; up = up.parentElement) sum += up === document.documentElement ? 0 : up.scrollTop; return Math.round(sum); });
const wide = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** The same counts taken from the records themselves. */
function recorded(product) {
  const rows = Object.values(units).filter(u => !product || u.feature.startsWith(product + ':'));
  return { rows: rows.length, landed: rows.filter(u => u.landed_at).length, waiting: rows.filter(u => u.held_at).length };
}
async function expectCounts(page, product) {
  const want = recorded(product), area = monitor(page);
  await expect(area.locator('.pm-summary')).toContainText(want.rows + ' records');
  await expect(area.locator('.mon-metrics b').first()).toHaveText(String(want.rows));
  await expect(area.locator('.mon-metrics b').last()).toHaveText(String(want.landed));
  const waiting = area.getByRole('button', { name: /Held or blocked in view/ });
  if (want.waiting) await expect(waiting).toContainText('· ' + want.waiting);
  else await expect(waiting).toHaveCount(0);
}

for (const width of [1280, 390]) {
  test('the counts name their project, period and products, and a missing source is not zero, at ' + width, async ({ page }) => {
    const writes = watchWrites(page);
    await page.setViewportSize({ width, height: 900 });
    await project(page, async () => {
      const area = monitor(page), foot = area.locator('.pm-foot');
      await expect(foot).toContainText('Listed without a roadmap: Forge. Not counted as empty.', { timeout: 25000 });
      await expect(area.locator('.reading-project')).toHaveText('Project ws');
      await expect(area).toContainText('Partial queue coverage');
      await shot(page, '1-cold-open-' + width);
      const period = area.getByLabel('Monitor period', { exact: true }), product = area.getByLabel('Product', { exact: true });
      await period.selectOption('7');
      await expectCounts(page);
      await expect(card(page, 'Compose')).toContainText('1 held');
      await expect(card(page, 'SmartMemory')).toContainText('1 landing');
      for (const [id, other] of [['compose', 'Recall across notes'], ['smartmemory', 'Export account balances']]) {
        await product.selectOption(id);
        await expectCounts(page, id);
        await expect(area).not.toContainText(other);
      }
      await product.selectOption('forge');
      await expect(area).toContainText('Forge is listed, but its roadmap folder does not exist. Its planned work is unknown here, not zero.');
      await area.locator('.pm-top').scrollIntoViewIfNeeded();
      await shot(page, '2-forge-absent-' + width);

      // The three layouts keep the choices, the keyboard place and the place on the page.
      await product.selectOption('compose');
      await area.getByLabel('Queue state', { exact: true }).selectOption('held');
      await expect(area.locator('.pm-summary')).toContainText('1 record');
      await area.locator('.pm-layout').evaluate(el => el.scrollIntoView());
      const start = await scrolled(area);
      expect(start, 'the page is scrolled before the layouts change').toBeGreaterThan(100);
      for (const name of ['Landscape', 'Command center', 'Portfolio']) {
        const tab = button(area, name);
        await tab.focus();
        const before = await tab.boundingBox();
        await tab.press('Enter');
        await expect(tab).toHaveAttribute('aria-pressed', 'true');
        await expect(tab).toBeFocused();
        await expect(period).toHaveValue('7');
        await expect(product).toHaveValue('compose');
        await expect(area.getByLabel('Queue state', { exact: true })).toHaveValue('held');
        await expect(area.locator('.pm-summary')).toContainText('1 record');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        const after = await tab.boundingBox();
        expect(await scrolled(area), name + ' scrolled the page').toBe(start);
        expect(Math.abs(after.y - before.y), name + ' moved the controls').toBeLessThanOrEqual(1);
        await shot(page, '3-' + name.toLowerCase().replace(' ', '-') + '-' + width);
      }
      expect(await wide(page)).toBeLessThanOrEqual(0);
      await page.reload();
      await expect(product).toHaveValue('compose', { timeout: 25000 });
      await expect(period).toHaveValue('7');
      expect(writes).toEqual([]);
    }, { openTask: false, prepare: files => prepare(files, { broken: true }) });
  });
}

for (const width of [1280, 390]) {
  test('one blocked attempt: answer, restart, the same attempt, then its dependencies, at ' + width, async ({ page }) => {
    const writes = watchWrites(page);
    await page.setViewportSize({ width, height: 900 });
    await project(page, async ({ read, records, restart, run, ws }) => {
      const area = monitor(page), popup = page.getByRole('dialog', { name: 'Monitor evidence' });
      const plan = () => ['OUT-1', 'NOTES-3', 'HELLO-4'].map(c => readFileSync(join(ws, 'compose/docs/features', c, 'feature.json'), 'utf8'));
      const before = { run: readFileSync(run, 'utf8'), plan: plan() };
      const openHold = async () => {
        await area.getByLabel('Product', { exact: true }).selectOption('compose');
        await area.getByRole('button', { name: /Held or blocked in view/ }).click();
        await popup.locator('.pm-row').filter({ hasText: 'Export account balances' }).click();
      };
      await expect(area.locator('.pm-foot')).toContainText('Listed without', { timeout: 25000 });
      await openHold();
      await expect(popup).toContainText('Choose a format.');
      await expect(popup).toContainText('Workflow attempt 2');
      const impact = popup.getByRole('region', { name: 'Direct roadmap dependencies' });
      await expect(impact).toContainText('Also needs Review the export');
      await expect(impact).not.toContainText(/Recall guide|Welcome page/);
      await shot(page, '4-blocked-attempt-' + width);

      await popup.getByRole('button', { name: /Which format/ }).click();
      const question = page.getByTestId('ask-test-format');
      await question.getByRole('button', { name: 'PDF' }).click();
      await shot(page, '5-answer-' + width);
      await question.getByRole('button', { name: 'Send' }).click();
      await page.getByRole('button', { name: 'Return to task' }).click();
      const drawer = page.getByRole('dialog'), receipt = drawer.getByRole('region', { name: 'Decision outcome' });
      await expect(receipt).toContainText('PDF');
      await expect(receipt).toContainText('No other recorded questions');
      await expect(receipt).toContainText('Task status · Held');
      await restart();
      await expect(receipt).toContainText('PDF', { timeout: 30000 });
      await expect(drawer).toContainText('Attempt 2');
      await shot(page, '6-receipt-after-restart-' + width);
      expect(read().filter(r => r.status === 'closed').map(r => r.id)).toEqual([format.id]);
      expect(records().filter(r => r.id === format.id).map(r => r.state)).toEqual(['done']);
      expect(writes.filter(w => w.includes('owner-answer'))).toHaveLength(1);

      // The answer started nothing and changed no plan. The team's own hold still stands.
      expect({ run: readFileSync(run, 'utf8'), plan: plan() }).toEqual(before);
      await page.goto(new URL('/?view=first', page.url()).href);
      await expect(area.locator('.pm-foot')).toContainText('Listed without', { timeout: 25000 });
      await openHold();
      await expect(popup.getByRole('button', { name: /Which format/ })).toHaveCount(0);
      await impact.getByRole('button', { name: /View path to Release notes/ }).click();
      const chart = page.getByRole('region', { name: 'Parallel paths' }).locator('.lp-chart');
      await expect(chart.locator('.lp-card')).toHaveCount(3);
      await expect(chart).not.toContainText(/Recall|Welcome page/);
      await shot(page, '7-dependencies-' + width);
      await page.goBack();
      await expect(popup).toContainText('Workflow attempt 2');
      await page.keyboard.press('Escape');

      // Replay shows what was recorded about the same attempt. A delivery is not an acceptance.
      await card(page, 'Compose').locator('.pm-sky').getByRole('button', { name: /Dispatched 3/ }).click();
      await button(popup, 'Replay workspace activity').click();
      const replay = page.getByRole('region', { name: 'Activity Replay' });
      await replay.getByRole('slider').press('End');
      await expect(replay.locator('.activity-evidence')).toContainText('Delivered');
      await expect(replay).toContainText('acceptance unconfirmed');
      await button(replay, 'Inspect handoff revision 1').click();
      await expect(replay.getByRole('region', { name: 'Recorded attempt' })).toContainText('attempt-2');
      // The handoff was made once and the workflow step ran twice: each number says what it counts.
      await expect(replay.getByRole('heading', { level: 2 }).last()).toContainText('Handoff revision 1');
      await expect(replay).toContainText(unit);
      await shot(page, '8-replay-' + width);
      await button(replay, 'Back to Activity').click();
      await button(page, 'Return to Monitor').click();
      await expect(button(popup, 'Replay workspace activity')).toBeFocused();
      expect(await wide(page)).toBeLessThanOrEqual(0);
      expect(writes.filter(w => !w.includes('owner-answer'))).toEqual([]);
    }, { openTask: false, prepare });
  });
}
