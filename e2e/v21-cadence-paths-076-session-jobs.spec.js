// The Jobs card under a selected session: its totals are that session's, not every job's. Two tabs of one name cannot be told
// apart by a job (the registry records the name only), so show one combined total labeled with that name.
import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withBoard } from '../test/helpers/v21-cadence-paths-fixture.js';

const ALL = '1 dead-open · 0 stalled · 1 alive · 0 unknown · 0 done';

/** A second session's job, whose process has already ended: it counts as dead-open, so every total differs from alpha-builder's. */
function addOtherJob(home) {
  const ts = Math.floor(Date.now() / 1000) - 600;
  const pid = spawnSync(process.execPath, ['-e', '']).pid;
  const add = { op: 'add', id: 'beta-review-job', ts, pid, pid_start: ts, label: 'BETA review', account: 'seat4', kind: 'review' };
  writeFileSync(join(home, '.claude', 'session-state', 'jobs', 'beta-reviewer.jsonl'), JSON.stringify(add) + '\n');
}

async function openSession(page, base, name) {
  await page.goto(base + '/?view=cadence');
  await page.getByTestId('cadence-view').locator('[data-seat="seat3"]').getByRole('button', { name: 'seat3', exact: true }).click();
  const fleet = page.getByTestId('fleet-view');
  await fleet.locator('li[data-session="' + name + '"]').first().getByRole('button', { name, exact: true }).click();
  await expect(page.getByTestId('fleet-scope')).toContainText('showing session ' + name);
  return fleet;
}

const read = (jobs) => ({ total: jobs.locator('header .cb-num'), counts: jobs.locator('[data-job-counts]'), scope: jobs.locator('[data-job-scope]') });

test('076 a session shows its own totals, a session without jobs shows none, and clear brings all back', async ({ page }) => {
  await withBoard(page, '076-session-jobs', async ({ base, sb, shot }) => {
    addOtherJob(sb.home);
    const fleet = await openSession(page, base, 'alpha-builder');
    const jobs = page.getByTestId('fleet-jobs');
    const { total, counts, scope } = read(jobs);
    const see = async (name) => {
      await jobs.scrollIntoViewIfNeeded();
      await shot(name);
      console.log('OBSERVED ' + name + ': ' + JSON.stringify(await jobs.innerText()));
    };
    await expect(scope).toContainText('showing 1 job of session alpha-builder');
    await expect(total).toHaveText('1');
    await expect(counts).toHaveText('0 dead-open · 0 stalled · 1 alive · 0 unknown · 0 done');
    await see('own-totals');

    await page.getByTestId('fleet-scope').getByRole('button', { name: 'clear' }).click();
    await expect(scope).toHaveCount(0);
    await expect(total).toHaveText('2');
    await expect(counts).toHaveText(ALL);
    await expect(jobs.locator('[data-job="beta-review-job"]')).toBeVisible();
    await see('cleared');

    await fleet.locator('li[data-session="alpha-helper"]').getByRole('button', { name: 'alpha-helper', exact: true }).click();
    await expect(scope).toContainText('showing 0 jobs of session alpha-helper');
    await expect(total).toHaveText('0');
    await expect(counts).toHaveText('0 dead-open · 0 stalled · 0 alive · 0 unknown · 0 done');
    await expect(jobs.locator('[data-job]')).toHaveCount(0);
    await see('no-jobs');

    await scope.getByRole('button', { name: 'clear' }).click();
    await expect(total).toHaveText('2');
    await expect(counts).toHaveText(ALL);
  }, { job: 'alpha-builder' });
});

test('076 two sessions of one name: labeled combined total, the jobs stay listed, and clear brings the totals back', async ({ page }) => {
  await withBoard(page, '076-twins', async ({ base, sb, shot }) => {
    addOtherJob(sb.home);
    const file = join(sb.home, 'stand-ins', 'sm_status.json');
    const status = JSON.parse(readFileSync(file, 'utf8'));
    const tabs = status.sources.sessions.value;
    tabs.push({ ...tabs.find((t) => t.name === 'alpha-builder'), session_id: 'dddddddd-1111-2222-3333-444444444444' });
    writeFileSync(file, JSON.stringify(status));

    const fleet = await openSession(page, base, 'alpha-builder');
    await expect(fleet.locator('li[data-session="alpha-builder"]')).toHaveCount(2);
    const jobs = page.getByTestId('fleet-jobs');
    const { total, counts, scope } = read(jobs);
    await expect(scope).toContainText('2 sessions are named alpha-builder. Jobs record only the name, so these totals combine both sessions.');
    await expect(scope).toContainText('showing 1 job recorded under the name alpha-builder');
    await expect(jobs.locator('header')).toContainText('Combined for alpha-builder');
    await expect(total).toHaveText('1');
    await expect(counts).toHaveText('0 dead-open · 0 stalled · 1 alive · 0 unknown · 0 done');
    await jobs.getByRole('button', { name: /^show all/ }).click();
    await expect(jobs.locator('[data-job="alpha-db-job"]')).toBeVisible();
    await expect(jobs.locator('[data-job="beta-review-job"]')).toHaveCount(0);
    await jobs.scrollIntoViewIfNeeded();
    await shot('shared-name');
    console.log('OBSERVED shared-name: ' + JSON.stringify(await jobs.innerText()));

    await page.getByTestId('fleet-scope').getByRole('button', { name: 'clear' }).click();
    await expect(total).toHaveText('2');
    await expect(counts).toHaveText(ALL);
  }, { job: 'alpha-builder' });
});
