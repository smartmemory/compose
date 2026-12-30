import { expect, test } from '@playwright/test';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { project, format, line, unit } from './decision-project.mjs';
import { attemptFiles } from '../test/helpers/task-execution.js';

test('a task can inspect its recorded attempt and earlier checkout without substituting another job on refresh', async ({ page }, info) => {
  let files;
  const writes = [], faults = [];
  page.on('pageerror', e => faults.push(e.message));
  page.on('request', r => {
    const path = new URL(r.url()).pathname;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method()) && /activity|start|owner-answer|approval|launch|dispatch/.test(path)) writes.push(path);
  });
  const prepare = ({ ws, home, queue }) => {
    const cfg = join(ws, '.compose/compose.json');
    writeFileSync(cfg, JSON.stringify({ ...JSON.parse(readFileSync(cfg)), workspaceId: 'ws', paths: { roadmap: 'docs/ROADMAP.md' } }));
    writeFileSync(queue, line({ ...format, ts: Math.floor(Date.now() / 1000) - 1000 }));
    files = attemptFiles(ws, join(home, '.claude/state/job-worktrees'), unit, { unfinished: 'running' });
  };
  await project(page, async ({ drawer, read }) => {
    const before = read();
    const inspect = drawer.getByRole('button', { name: 'Inspect execution' });
    await inspect.press('Enter');
    const region = drawer.getByRole('region', { name: 'Job evidence' });
    await expect(region).toContainText('Recorded result', { timeout: 20000 });
    await expect(region).toContainText('Viewing attempt 2');
    await expect(drawer).toContainText('Checked');
    await expect(drawer).toContainText('Older records');
    const last = drawer.getByRole('button', { name: /Attempt 3/ });
    await expect(last).toContainText('Last known · Running');
    await expect(last).not.toContainText('Running at check');
    await expect(last).toHaveAttribute('aria-pressed', 'false');
    await expect(region).toContainText('codex');
    await expect(region).toContainText('test-east');
    await expect(region).toContainText('shipping');
    await expect(region).toContainText('session-2');
    await expect(region).toContainText('checkout-2/reports');
    await expect(region).toContainText('removed');
    const first = drawer.getByRole('button', { name: /Attempt 1 Failed/ });
    await first.press('Enter');
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await expect(region).toContainText('Viewing attempt 1');
    await expect(region).toContainText('claude');
    await expect(region).toContainText('MachineNot recorded');
    await expect(region).toContainText('feature/reports-1');
    await expect(region).not.toContainText('test-east');
    await region.locator('summary').click();
    await expect(region).toContainText('start-1');
    await expect(region).toContainText('1'.repeat(40));
    await expect(drawer.getByRole('button', { name: /Attempt 2 Failed/ })).toContainText('2m 00s');
    await expect(drawer).not.toContainText(/wrong-mark|wrong-label|hidden-|\/private\//);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 880 });
      await first.scrollIntoViewIfNeeded();
      expect(await drawer.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      await page.screenshot({ path: info.outputPath('inspector-' + width + '.png') });
    }
    rmSync(files.jobs[0]);
    await drawer.getByRole('button', { name: 'Refresh execution' }).click();
    await expect(drawer).toContainText('The selected job is no longer verified');
    await expect(region).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: /Attempt 2 Failed/ })).toHaveAttribute('aria-pressed', 'false');
    await inspect.click();
    await expect(drawer.getByRole('region', { name: 'Last recorded attempt' })).toContainText('Attempt 2');
    expect(read()).toEqual(before);
    expect(writes).toEqual([]);
    expect(faults).toEqual([]);
  }, { localRun: true, prepare });
});
