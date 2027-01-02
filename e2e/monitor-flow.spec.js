// Queue events locate a time. Only the workspace journal can prove a handoff.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { readFlow } from '../lib/flow-location.js';
import { dayKey } from '../src/overview/monitor/profile.js';
import { run } from './activity-project.mjs';

const row = (title, at) => ({ title, product: 'Ledger', project: 'app', state: 'review',
  dispatched_at: new Date(at).toISOString() });
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function chart(page, base, days, date) {
  await page.goto(base + '/?view=first');
  const monitor = page.getByRole('region', { name: 'Project activity' });
  await expect(monitor).toBeVisible({ timeout: 25000 });
  await monitor.getByLabel('Monitor period').selectOption(days);
  if (date) await monitor.getByLabel('Period ending').fill(dayKey(date));
  await monitor.getByLabel('Product', { exact: true }).selectOption('Ledger');
  await monitor.getByLabel('Queue state', { exact: true }).selectOption('review');
  return { monitor, popup: monitor.getByRole('dialog', { name: 'Monitor evidence' }) };
}

test('a project day opens workspace receipts, then returns from the exact attempt to the same filtered chart', async ({ page }) => {
  // Keep all three receipts on one calendar day even when this runs at midnight.
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  await run(page, async ({ area, base, visit, accept, journal }) => {
    const receipt = accept();
    const original = readFileSync(journal);
    const { monitor, popup } = await chart(page, base, '7');
    await button(monitor, 'Landscape').click();
    const target = button(monitor, '2.0.2');
    await target.click();
    await expect(target).toHaveAttribute('aria-pressed', 'true');
    const bar = monitor.locator('.pm-sky').getByRole('button', { name: /Dispatched 14/ });
    await bar.press('Enter');
    await expect(popup).toContainText('14 records');
    const search = popup.getByLabel('Find in these records');
    await search.fill('accounts');
    await button(popup, 'Next items').click();
    await expect(popup).toContainText('13–13 of 13');
    const url = page.url();
    const replay = button(popup, 'Replay workspace activity');
    await expect(replay).toBeVisible();
    await replay.press('Enter');
    await expect(button(area, 'Replay')).toHaveAttribute('aria-pressed', 'true');
    const at = new Date(visit.from + 120000);
    const from = at.setHours(0, 0, 0, 0), until = at.setDate(at.getDate() + 1);
    expect(readFlow(new URL(page.url()).search)).toMatchObject({ workspace: visit.workspace, from, until });
    expect(page.url()).not.toMatch(/Ledger|accounts|monitorProduct/);
    const slider = area.getByRole('slider');
    await expect(slider).toHaveValue('0');
    await expect(button(area, 'Play replay')).toBeVisible();
    await slider.press('End');
    const evidence = area.locator('.activity-evidence');
    await expect(evidence.locator('.activity-state')).toHaveText('Accepted');
    await area.getByText('Receipt and identity').click();
    await expect(evidence).toContainText(receipt.event);
    await button(area, 'Inspect handoff revision 1').click();
    await expect(area.getByRole('region', { name: 'Recorded attempt' })).toContainText('attempt-TEST-EXPORT');
    await button(area, 'Back to Activity').click();
    await expect(slider).toHaveValue('2');
    await button(page, 'Return to Monitor').click();
    await expect(replay).toBeFocused();
    await expect(search).toHaveValue('accounts');
    await expect(popup).toContainText('13–13 of 13');
    await page.keyboard.press('Escape');
    await expect(bar).toBeFocused();
    await expect(monitor.getByLabel('Monitor period')).toHaveValue('7');
    await expect(monitor.getByLabel('Product', { exact: true })).toHaveValue('Ledger');
    await expect(monitor.getByLabel('Queue state', { exact: true })).toHaveValue('review');
    await expect(button(monitor, 'Landscape')).toHaveAttribute('aria-pressed', 'true');
    await expect(target).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(url);
    expect(readFileSync(journal)).toEqual(original);
  }, null, {
    from: yesterday.setHours(11, 0, 0, 0),
    // One more than the 12 rows of a popup page mention accounts.
    queue: ({ visit }) => Object.fromEntries(['Export accounts', ...Array.from({ length: 12 }, (_, i) => 'Check accounts ' + (i + 1)),
      'Review taxes'].map((title, i) => [i ? 'TEST-' + i : 'TEST-EXPORT', {
        ...row(title, visit.from + 120000), target_release: i ? '2.0.2' : '2.1.0',
      }])),
  });
});

test('one hourly queue mark is not a transfer and Back restores its Portfolio popup on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const date = new Date();
  date.setDate(date.getDate() - 2);
  const from = date.setHours(11, 0, 0, 0);
  await run(page, async ({ area, base, visit, journal }) => {
    const original = readFileSync(journal);
    const { monitor, popup } = await chart(page, base, '1', date);
    const bar = monitor.locator('.pm-sky').getByRole('button', { name: /Dispatched 1/ });
    await bar.click();
    await expect(popup).toContainText('Export accounts');
    const replay = button(popup, 'Replay workspace activity');
    expect(await popup.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await replay.click();
    await expect(area).toContainText(/No (recorded events in this interval|confirmed events in the available sources)/);
    expect(readFlow(new URL(page.url()).search)).toMatchObject({ workspace: visit.workspace, from, until: from + 3600000 });
    await expect(area.locator('.activity-evidence')).toHaveCount(0);
    await expect(button(area, '1h')).toHaveAttribute('aria-pressed', 'false');
    await button(area, 'Look back 30 days').click();
    await expect(area.getByRole('slider')).toBeVisible();
    await expect(button(area, '30d')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Return to Monitor')).toBeVisible();
    await page.goBack();
    await expect(replay).toBeFocused();
    await button(popup, 'Close ×').click();
    await expect(bar).toBeFocused();
    expect(readFileSync(journal)).toEqual(original);
  }, null, { queue: () => ({ 'TEST-EXPORT': row('Export accounts', from + 900000) }) });
});

test('Live, Replay and the current handoff keep one assignment and return to the originating chart', async ({ page }) => {
  await run(page, async ({ area, base, accept, progress, journal }) => {
    accept();
    const reported = progress();
    const original = readFileSync(journal);
    const { monitor, popup } = await chart(page, base, '7');
    const bar = monitor.locator('.pm-sky').getByRole('button', { name: /Dispatched 1/ });
    await bar.click();
    await button(popup, 'Replay workspace activity').click();
    await button(area, 'Live').click();
    await expect(button(area, 'Live')).toHaveAttribute('aria-pressed', 'true');
    const evidence = area.locator('.activity-evidence');
    await expect(evidence.locator('.activity-state')).toHaveText('Progress');
    await button(area, 'Replay').click();
    await expect(button(area, 'Replay')).toHaveAttribute('aria-pressed', 'true');
    await area.getByText('Receipt and identity').click();
    await expect(evidence).toContainText(reported.event);
    await button(area, 'Inspect handoff revision 1').click();
    const attempt = area.getByRole('region', { name: 'Recorded attempt' });
    await expect(attempt).toContainText('attempt-TEST-EXPORT');
    await button(attempt, 'Current handoff in Monitor').click();
    const current = page.getByRole('dialog', { name: 'Work handoff' });
    await expect(current).toContainText('attempt-TEST-EXPORT');
    await expect(current).toContainText('finding.md');
    await expect(current).toContainText('reviewer');
    await expect(current.getByRole('img', { name: 'Accepted, recorded' })).toBeVisible();
    await expect(current.getByRole('img', { name: 'Progress, recorded' })).toBeVisible();
    await page.keyboard.press('Escape');
    await button(area, 'Back to Activity').click();
    await button(page, 'Return to Monitor').click();
    await expect(button(popup, 'Replay workspace activity')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(bar).toBeFocused();
    expect(readFileSync(journal)).toEqual(original);
  }, null, { queue: ({ visit }) => ({ 'TEST-EXPORT': row('Export accounts', visit.from + 180000) }) });
});
