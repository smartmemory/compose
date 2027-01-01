// A past build opens the Stratum run its record names, and Back lands on that attempt. Nothing is started.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { appendBuildHistory } from '../lib/build-history.js';
import { historyWorkflow } from '../test/helpers/history-workflow.js';
import { editableFlow } from './editable-flow.mjs';

const when = n => new Date(Date.UTC(2026, 2, 10, 8, n)).toISOString();
const record = (featureCode, n, flowId) => ({ featureCode, flowId, mode: 'feature', status: 'failed',
  startedAt: when(n), completedAt: when(n + 5), durationMs: 300000, steps: [{ id: 'review', status: 'failed' }],
  failureReason: 'The export check failed.' });

async function withAttempts(page, visit) {
  const sb = makeSandbox('past-build-run');
  let app;
  try {
    const run = await historyWorkflow(sb);
    const data = join(sb.ws, '.compose/data');
    // A work item for the attempt, so its feature code opens the side panel.
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, 'vision-state.json'), JSON.stringify({ connections: [], gates: [], items: [{
      id: 'export-item', type: 'feature', title: 'Export check', status: 'in_progress', phase: 'implementation',
      lifecycle: { featureCode: 'TEST-EXPORT' }, createdAt: when(0), updatedAt: when(0) }] }));
    appendBuildHistory(data, record('TEST-OLDER', 1, null));
    appendBuildHistory(data, record('TEST-EXPORT', 11, run.runId));
    appendBuildHistory(data, record('TEST-LATER', 21, null));
    app = await editableFlow(sb);
    const errors = [], writes = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      const { pathname } = new URL(request.url());
      if (request.method() !== 'GET' && /build|stratum|dispatch|retry|launch/.test(pathname)) writes.push(pathname);
    });
    const landed = () => appendBuildHistory(data, record('TEST-NEWEST', 31, null));
    await visit({ base: app.base, runId: run.runId, landed });
    expect(errors).toEqual([]);
    expect(writes).toEqual([]);
  } finally {
    await app?.stop();
    sb.remove();
  }
}

const inspector = async (page, runId) => {
  await expect(page).toHaveURL(/view=stratum/);
  await expect(page.getByTestId('stratum-view')).toContainText(runId.slice(0, 8));
  await expect(page.getByTestId('stratum-view')).toContainText('review');
};

test('Past builds opens the recorded run and Back returns to that attempt', async ({ page }, info) => {
  await withAttempts(page, async ({ base, runId, landed }) => {
    await page.goto(base + '/?view=build-history');
    const summaries = page.getByText('Attempt details');
    await expect(summaries).toHaveCount(3, { timeout: 30000 });
    await page.getByRole('button', { name: 'TEST-EXPORT', exact: true }).click();
    await expect(page.getByTestId('context-sources')).toBeVisible();
    await summaries.nth(1).click();
    const open = page.getByRole('button', { name: 'Open this run' });
    await expect(open).toHaveCount(1);
    await page.screenshot({ path: info.outputPath('past-1-attempt.png') });
    await open.click();
    await inspector(page, runId);
    await page.screenshot({ path: info.outputPath('past-2-run.png') });
    landed();
    await page.goBack();
    await expect(page).toHaveURL(/view=build-history/);
    await expect(summaries).toHaveCount(4);
    await expect(open).toBeFocused();
    await expect(open).toBeInViewport();
    await expect(page.locator('details[open]').filter({ has: open })).toHaveCount(1);
    await page.screenshot({ path: info.outputPath('past-3-back.png') });
    // A reload of the attempt, and one inside the run before Back, still end on this attempt.
    const same = async () => {
      await expect(page.locator('details[open]').filter({ has: open })).toHaveCount(1);
      await expect(page.locator('details[open]')).toHaveCount(1);
      await expect(open).toBeInViewport();
    };
    await page.reload();
    await same();
    await open.click();
    await inspector(page, runId);
    await page.reload();
    await inspector(page, runId);
    await page.goBack();
    await same();
  });
});

test('Overview build history opens the recorded run and Back returns to that attempt', async ({ page }, info) => {
  await withAttempts(page, async ({ base, runId, landed }) => {
    await page.goto(base + '/?view=first');
    await page.getByRole('button', { name: 'Find a build' }).click();
    const drawer = page.getByRole('dialog', { name: 'Workspace builds' });
    await expect(drawer.getByRole('article')).toHaveCount(3);
    const row = drawer.getByRole('article').filter({ hasText: 'TEST-EXPORT' });
    await row.getByText('Attempt details').click();
    const open = row.getByRole('button', { name: 'Open run · ' + runId });
    await page.screenshot({ path: info.outputPath('overview-1-attempt.png') });
    await open.click();
    await inspector(page, runId);
    await page.screenshot({ path: info.outputPath('overview-2-run.png') });
    landed();
    await page.goBack();
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('article')).toHaveCount(4);
    await expect(open).toBeFocused();
    await expect(open).toBeInViewport();
    await page.screenshot({ path: info.outputPath('overview-3-back.png') });
  });
});
