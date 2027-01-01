// Real, old launch events. No active task, matching Compose build or worker is needed.
import { test, expect } from '@playwright/test';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';
import { attemptFiles } from '../test/helpers/task-execution.js';

test('find an earlier agent start without an active task and return to the build search', async ({ page }) => {
  const sb = makeSandbox('test-monitor-job-history'), taken = new Set();
  const writes = [], errors = [], lookups = [], targeted = [];
  let server, ui;
  try {
    const unit = 'TEST-HISTORY-1', asOf = Date.now() - 35 * 86400000;
    const { jobs, flow } = attemptFiles(sb.ws, join(sb.home, '.claude/state/job-worktrees'), unit, { unfinished: 'running', asOf });
    const file = join(sb.ws, '.compose/compose.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file)), workspaceId: 'ws', paths: { roadmap: 'docs/ROADMAP.md' } }));
    const saved = readFileSync(flow);
    server = await startServer(sb, taken);
    if (process.env.COMPOSE_PACKAGED_UI !== '1') ui = await startCockpit(sb, server, taken);
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => {
      const { pathname, searchParams } = new URL(r.url());
      if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method()) && pathname !== '/api/desktop/access') writes.push(pathname);
      if (pathname === '/api/builds/activity') lookups.push(r.headers()['x-compose-workspace-id']);
      if (pathname.startsWith('/api/units/') && pathname.endsWith('/activity')) targeted.push([pathname, searchParams.get('job')]);
    });
    await page.goto((ui ?? server).base + '/?view=first');
    const find = page.getByRole('button', { name: 'Find a build', exact: true });
    await expect(find).toBeVisible({ timeout: 30000 });
    const url = page.url();
    await find.click();
    const dialog = page.getByRole('dialog');
    const builds = dialog.getByRole('searchbox', { name: 'Find a build' });
    await builds.fill('SHIP-1');
    await expect(dialog).toContainText('No builds recorded');
    expect(lookups).toEqual([]);
    const open = dialog.getByRole('button', { name: 'Agent jobs', exact: true });
    await expect(open).toBeVisible();
    await open.press('Enter');
    const search = dialog.getByRole('searchbox', { name: 'Find an agent job' });
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('SHIP-1');
    const rows = dialog.getByRole('button', { name: /TEST-HISTORY-1/ });
    await expect(rows).toHaveCount(3, { timeout: 15000 });
    await expect(rows.first()).toContainText('Last known · Running');
    await expect(dialog).not.toContainText('Running at check');
    await search.fill('test-east codex');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('Attempt 2');
    expect(targeted).toEqual([]);
    await rows.click();
    const details = dialog.getByRole('region', { name: 'Job evidence' });
    await expect(details).toContainText('checkout-2/reports');
    await expect(details).toContainText('session-2');
    await expect(details.locator('.execution-place')).toHaveCount(1);
    await expect(details).not.toContainText('checkout-1');
    await search.fill('session-1');
    await expect(details).toHaveCount(0);
    await rows.press('Enter');
    await expect(details).toContainText('checkout-1/reports');
    await expect(details).toContainText('feature/reports-1');
    await expect(details).not.toContainText('test-east');
    await expect(details.locator('.execution-place')).toHaveCount(1);
    await expect(details).not.toContainText(/wrong-mark|wrong-label|hidden-|future|private\//);
    expect(targeted).toEqual(['start-2', 'start-1'].map(mark => ['/api/units/' + unit + '/activity', mark]));
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    rmSync(jobs[0]);
    await dialog.getByRole('button', { name: 'Refresh agent jobs' }).click();
    await expect(dialog).toContainText('The selected job is no longer verified.');
    await expect(dialog).toContainText('Some project activity could not be verified.');
    await expect(details).toHaveCount(0);
    await expect(search).toHaveValue('session-1');
    await search.fill('');
    await expect(rows).toHaveCount(2);
    await expect(details).toHaveCount(0);
    expect(lookups).toEqual(['ws', 'ws']);
    await search.focus();
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
    await expect(builds).toHaveValue('SHIP-1');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(find).toBeFocused();
    expect(page.url()).toBe(url);
    expect(readFileSync(flow)).toEqual(saved);
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    stopAll(ui?.child, server?.child);
    sb.remove();
  }
});
