// 075, second half of the seat link's promise. The seat name on the board is titled "<seat>: its sessions and jobs"
// (SeatStrip.tsx). Cadence's own screen narrows the jobs to that seat (AttentionList.tsx, onlyIds). This asks the same
// of Compose's Fleet: seat4 runs nothing, so the seat3 job must not be listed under it.
import { test, expect } from '@playwright/test';
import { withBoard } from '../test/helpers/v21-cadence-paths-fixture.js';

test('075 a seat shows its own jobs, not another seat\'s', async ({ page }) => {
  await withBoard(page, '075-seat-jobs', async ({ base, shot }) => {
    await page.goto(base + '/?view=cadence');
    const view = page.getByTestId('cadence-view');
    const seat4 = view.locator('[data-seat="seat4"]').getByRole('button', { name: 'seat4', exact: true });
    await expect(seat4).toHaveAttribute('title', /its sessions and jobs/);
    await seat4.click();
    const fleet = page.getByTestId('fleet-view');
    await expect(page.getByTestId('fleet-scope')).toContainText('showing seat seat4');
    await expect(fleet.locator('[data-session-scope]')).toContainText('showing seat seat4');
    const jobs = page.getByTestId('fleet-jobs');
    await expect(jobs.locator('[data-job-counts]')).toBeVisible();
    const more = jobs.getByRole('button', { name: /^show all/ });
    await page.waitForTimeout(2000);
    if (await more.count()) await more.click();
    await shot('seat4-jobs');
    console.log('OBSERVED under seat4: ' + JSON.stringify(await jobs.innerText()));
    await expect(jobs.locator('[data-job="alpha-db-job"]'), 'a seat3 job is not listed under seat4').toHaveCount(0);
  }, { job: 'alpha-builder' });
});

test('075 the seat that runs the job lists it, clear brings the whole list back and Back returns to the board', async ({ page }) => {
  await withBoard(page, '075-seat-own-jobs', async ({ base, shot }) => {
    await page.goto(base + '/?view=cadence');
    await page.getByTestId('cadence-view').locator('[data-seat="seat3"]').getByRole('button', { name: 'seat3', exact: true }).click();
    const jobs = page.getByTestId('fleet-jobs');
    await expect(jobs.locator('[data-job-scope]')).toContainText('showing 1 open job of seat seat3');
    await jobs.getByRole('button', { name: /^show all/ }).click();
    await expect(jobs.locator('[data-job="alpha-db-job"]')).toBeVisible();
    await expect(jobs.locator('[data-job-counts]')).toContainText('1 alive');
    await shot('seat3-jobs');
    console.log('OBSERVED under seat3: ' + JSON.stringify(await jobs.innerText()));
    await expect(jobs.getByText(/Finished jobs are not listed by seat. View them in/)).toBeVisible();
    await jobs.getByRole('button', { name: 'All seats' }).click();
    await expect(jobs.locator('[data-job-scope]')).toHaveCount(0);
    await expect(jobs.locator('[data-job-counts]')).toContainText('0 done');
    await expect(jobs.locator('[data-job="alpha-db-job"]')).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId('cadence-view').locator('[data-seat="seat3"]')).toBeVisible();
  }, { job: 'alpha-builder' });
});
