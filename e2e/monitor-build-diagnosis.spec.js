// The popup reads real build history and the loopback retry preview. No build
// or agent runs. The local workflow gives the engine real step names to inspect.
import { test, expect } from '@playwright/test';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appendBuildHistory, projectHistorySteps } from '../lib/build-history.js';
import { commitProject } from '../test/helpers/commit-project.js';
import { project } from './decision-project.mjs';

const failed = {
  featureCode: 'TEST-BALANCES', mode: 'bug', workflow: 'bug-fix', status: 'failed',
  task: 'Export all balances', flowId: 'test-balances-2', failureReason: 'Expected 750 accounts. Found 746.',
  startedAt: '2026-03-10T08:00:00Z', completedAt: '2026-03-10T08:05:00Z', durationMs: 300000,
  cost_usd: 0.45, usd_unknown_count: 1, usd_source: null,
  steps: projectHistorySteps([
    { stepId: 'read_data', agent: 'Codex', outcome: 'complete', durationMs: 15000,
      input_tokens: 320, output_tokens: 140, cost_usd: 0, usd_source: 'reported' },
    { stepId: 'match_accounts', agent: 'Claude', outcome: 'complete', durationMs: 50000,
      input_tokens: 1200, output_tokens: 1600, cost_usd: 0.08, usd_source: 'estimated', policyFindings: 2 },
    { stepId: 'match_accounts', agent: 'Claude', outcome: 'complete', durationMs: 89000,
      input_tokens: 2400, output_tokens: 2880, cost_usd: 0.32, usd_source: 'reported', retries: 1 },
    { stepId: 'check_totals', agent: 'Codex', outcome: 'failed', durationMs: 14000 },
  ]),
};
const ready = { featureCode: failed.featureCode, mode: 'bug', workflow: 'bug-fix', status: 'complete',
  completedAt: '2026-03-11T08:05:00Z', flowId: 'test-balances-3' };

function records({ ws }) {
  mkdirSync(join(ws, 'docs/bugs', failed.featureCode), { recursive: true });
  writeFileSync(join(ws, 'docs/bugs', failed.featureCode, 'description.md'), '# Export all balances\n');
  writeFileSync(join(ws, 'pipelines/bug-fix.stratum.yaml'), [
    'version: 1', 'contracts:', '  R: {phase: string, outcome: string, summary: string}',
    'flows:', '  entry: bug_fix', '  bug_fix:', '    input: {task: string}',
    '    output: {from: "${check_totals.output}", contract: R}', '    steps:',
    '      - {id: read_data, agent: codex, do: Read, out: R}',
    '      - {id: match_accounts, agent: claude, do: Match, out: R, after: [read_data]}',
    '      - {id: check_totals, agent: codex, do: Verify, out: R, after: [match_accounts]}',
  ].join('\n') + '\n');
  const root = join(ws, '.compose/data');
  appendBuildHistory(root, { featureCode: 'TEST-LEGACY', mode: 'feature', status: 'aborted',
    completedAt: failed.startedAt, failureReason: 'The file was unavailable.' });
  appendBuildHistory(root, failed);
}

function observe(page) {
  const previews = [], writes = [], faults = [];
  page.on('pageerror', error => faults.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/build/retry-preview') {
      previews.push({ workspace: request.headers()['x-compose-workspace-id'], query: Object.fromEntries(url.searchParams) });
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && /build|dispatch|retry|approval|launch|agent/.test(url.pathname)) {
      writes.push(url.pathname);
    }
  });
  return { previews, writes, faults };
}

test('compare recorded usage and inspect what the engine would repeat without starting it', async ({ page }) => {
  const { previews, writes, faults } = observe(page);
  await project(page, async ({ drawer, ws, queue, run }) => {
    const home = page.url();
    const files = [queue, run, join(ws, '.compose/data/build-history.jsonl')];
    const before = files.map(file => readFileSync(file));
    const enter = page.getByRole('button', { name: 'Find a build', exact: true });
    await enter.press('Enter');
    const row = drawer.getByRole('article').filter({ hasText: 'TEST-BALANCES' });
    await expect(row).toContainText('Found 746');
    await row.getByText('Attempt details').press('Enter');
    await expect(row.getByText(/Run cost · at least/)).toBeVisible();
    await expect(row).toContainText('at least $0.4500');
    await expect(row).toContainText('$0.00 reported');
    await expect(row).toContainText('$0.0800 estimated');
    await expect(row).toContainText('2,800 tokens · 2 violations');
    await expect(row).toContainText('5,280 tokens · 1 retry');
    await expect(row).toContainText('Cost unknown');
    await expect(row.locator('.attempt-price-bar')).toHaveCount(2);
    expect(previews).toEqual([]);
    const inspect = row.getByText('What would run again?');
    await inspect.press('Enter');
    const reading = row.getByTestId('retry-preview');
    await expect(reading).toBeVisible({ timeout: 20000 });
    await expect(reading).toContainText(/Read Data/i);
    await expect(reading).toContainText(/Match Accounts/i);
    await expect(reading).toContainText(/Check Totals/i);
    await expect(reading).toContainText('Unknown. The record of the earlier run cannot be read.');
    expect(previews).toEqual([{ workspace: 'ws', query: { featureCode: failed.featureCode, flowId: failed.flowId,
      mode: 'bug', completedAt: failed.completedAt } }]);
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 820 });
      expect(await drawer.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    }
    await inspect.press('Space');
    await expect(reading).toHaveCount(0);
    await expect(inspect).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(enter).toBeFocused();
    await expect(page).toHaveURL(home);
    expect(files.map(file => readFileSync(file))).toEqual(before);
    expect(writes).toEqual([]);
    expect(faults).toEqual([]);
  }, { openTask: false, prepare: records });
});

test('a missing workflow, a newer build and damaged history cannot supply a retry plan', async ({ page }) => {
  const { previews, writes, faults } = observe(page);
  await project(page, async ({ drawer, ws }) => {
    const root = join(ws, '.compose/data');
    await page.getByRole('button', { name: 'Find a build', exact: true }).click();
    const legacy = drawer.getByRole('article').filter({ hasText: 'TEST-LEGACY' });
    await legacy.getByText('What would run again?').click();
    await expect(legacy).toContainText('no record of the workflow');
    const field = drawer.getByRole('searchbox', { name: 'Find a build' });
    await field.fill('746');
    const row = drawer.getByRole('article');
    await expect(row).toHaveCount(1);
    appendBuildHistory(root, ready);
    await row.getByText('What would run again?').click();
    await expect(row).toContainText('no longer matches');
    await drawer.getByRole('button', { name: 'Refresh builds' }).click();
    await expect(drawer).toContainText('1 of 3 build records');
    await expect(row).toContainText('Found 746');
    await expect(row).toContainText('Latest result outside this search · Run finished');
    await expect(row.getByText('What would run again?')).toHaveCount(0);
    await field.fill('LEGACY');
    appendFileSync(join(root, 'build-history.jsonl'), 'malformed\n');
    await drawer.getByRole('button', { name: 'Refresh builds' }).click();
    await expect(drawer.locator('.caution')).toBeVisible();
    await expect(drawer).toContainText('TEST-LEGACY');
    await expect(drawer.getByText('What would run again?')).toHaveCount(0);
    expect(previews).toHaveLength(2);
    expect(writes).toEqual([]);
    expect(faults).toEqual([]);
  }, { openTask: false, prepare: records });
});

test('review in Builds rechecks the selected attempt, cancel and return to the same search without starting', async ({ page }) => {
  const { previews, writes, faults } = observe(page);
  await project(page, async ({ drawer, ws }) => {
    const home = page.url();
    const root = join(ws, '.compose/data');
    await page.getByRole('button', { name: 'Find a build', exact: true }).click();
    const field = drawer.getByRole('searchbox', { name: 'Find a build' });
    await field.fill('746');
    await drawer.getByText('What would run again?').press('Enter');
    const handoff = drawer.getByRole('button', { name: 'Review in Builds' });
    await expect(handoff).toBeVisible({ timeout: 10000 });
    await handoff.press('Enter');
    await expect(page).toHaveURL(/view=build-history/);
    const review = page.getByRole('dialog', { name: /Restart TEST-BALANCES/ });
    await expect(review).toBeVisible({ timeout: 15000 });
    await expect(review).toContainText('Export all balances');
    await expect(review).toContainText(/Match Accounts/i);
    await expect(review.getByTestId('start-copy')).toContainText('no Git repository');
    await expect(review.getByRole('button', { name: 'Confirm restart' })).toBeDisabled();
    expect(previews).toHaveLength(2);
    expect(previews[1]).toEqual(previews[0]);
    await review.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByTestId('past-build-retry')).toBeFocused();
    await expect(page.getByRole('region', { name: 'Attempt from Monitor' }).getByText(/Run cost · at least/)).toBeVisible();
    await page.getByRole('button', { name: 'Back to Monitor' }).click();
    await expect(page).toHaveURL(home);
    await expect(field).toHaveValue('746');
    await expect(handoff).toBeFocused();
    await expect(drawer.getByTestId('retry-preview')).toBeVisible();
    appendBuildHistory(root, ready);
    await handoff.press('Enter');
    await expect(page).toHaveURL(/view=build-history/);
    await expect(page.getByRole('alert').filter({ hasText: 'The selected attempt' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('past-build-retry')).toHaveCount(0);
    await page.goBack();
    await expect(field).toHaveValue('746');
    await expect(drawer).toContainText('Found 746');
    await expect(drawer).toContainText('Latest result outside this search · Run finished');
    await expect(handoff).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(faults).toEqual([]);
  }, { openTask: false, prepare: records });
});

test('a committed project can reach confirmation from a specific older result, with no automatic retry', async ({ page }) => {
  const { previews, writes, faults } = observe(page);
  await project(page, async ({ drawer, ws }) => {
    const history = join(ws, '.compose/data/build-history.jsonl');
    const before = readFileSync(history);
    await page.getByRole('button', { name: 'Find a build', exact: true }).click();
    const field = drawer.getByRole('searchbox', { name: 'Find a build' });
    await field.fill(failed.featureCode);
    await drawer.getByRole('button', { name: /Search history for exact feature ID/ }).click();
    await drawer.getByText('What would run again?').click();
    await drawer.getByRole('button', { name: 'Review in Builds' }).click();
    const review = page.getByRole('dialog', { name: /Restart TEST-BALANCES/ });
    await expect(review.getByTestId('start-copy')).toContainText('the project');
    await expect(review.getByRole('button', { name: 'Confirm restart' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('past-build-retry')).toBeFocused();
    await page.goBack();
    await expect(drawer.getByRole('button', { name: 'Review in Builds' })).toBeFocused();
    await expect(drawer.getByText('Clear feature · TEST-BALANCES')).toBeVisible();
    expect(previews.every(p => p.query.flowId === failed.flowId && p.workspace === 'ws')).toBe(true);
    expect(readFileSync(history)).toEqual(before);
    expect(writes).toEqual([]);
    expect(faults).toEqual([]);
  }, { openTask: false, prepare(fields) {
    records(fields);
    for (let i = 0; i < 52; i++) appendBuildHistory(join(fields.ws, '.compose/data'), { ...ready,
      featureCode: 'TEST-OTHER-' + i, flowId: 'test-other-' + i });
    commitProject(fields.ws);
  } });
});
