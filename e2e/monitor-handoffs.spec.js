// Work-control records belong to the workspace, independent of the chart period.
import { expect, test } from '@playwright/test';
import { dirname, join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { run } from './activity-project.mjs';

test('the first screen finds the exact handoff and last progress without leaving Monitor', async ({ page }, info) => {
  await run(page, async ({ base, offer, accept, progress, journal }) => {
    offer('TEST-EXPORT-OTHER');
    offer('TEST-IMPORT');
    accept();
    progress();
    const before = readFileSync(journal);
    await page.goto(base + '/?view=first');
    const start = page.url();
    const shortcut = page.getByRole('button', { name: '3 handoffs', exact: true });
    await expect(shortcut).toBeInViewport({ timeout: 20000 });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(shortcut).toBeInViewport();
      await page.screenshot({ animations: 'disabled', path: info.outputPath('start-' + width + '.png') });
    }
    await shortcut.press('Enter');
    const list = page.getByRole('dialog', { name: 'Handoffs' });
    const field = list.getByRole('searchbox', { name: 'Find a handoff' });
    await expect(field).toBeFocused();
    await field.fill('reviewer export');
    await expect(list.getByRole('status')).toContainText('2 of 3');
    await expect(list).not.toContainText('TEST-IMPORT');
    const row = list.getByRole('button', { name: /Review TEST-EXPORT\b.*In progress/ });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(row).toBeInViewport();
      expect(await list.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      await page.screenshot({ animations: 'disabled', path: info.outputPath('search-' + width + '.png') });
    }
    await row.press('Enter');
    const detail = page.getByRole('dialog', { name: 'Work handoff' });
    const trail = detail.getByRole('group', { name: 'Handoff events' });
    await expect(trail).toContainText('Offered byauthor');
    await expect(trail).toContainText('Accepted byreviewer');
    await expect(trail).toContainText('Progress byreviewer');
    const selected = detail.getByRole('article');
    await expect(field).toBeHidden();
    await expect(selected).toContainText('finding.md');
    await expect(selected).toContainText('attempt-TEST-EXPORT');
    await expect(selected).not.toContainText('TEST-EXPORT-OTHER');
    await expect(detail.getByText(/TEST-EXPORT-OTHER/).first()).toBeHidden();
    await expect(detail).not.toContainText('TEST-EXPORT-OTHER', { useInnerText: true });
    await expect(detail).not.toContainText('first review finding');
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(trail).toBeInViewport();
      expect(await detail.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      await page.screenshot({ animations: 'disabled', path: info.outputPath('handoff-' + width + '.png') });
    }
    await detail.getByText('Assignment and sources').click();
    await expect(detail.getByText('attempt-TEST-EXPORT', { exact: true })).toBeVisible();
    await detail.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(row).toBeFocused();
    await expect(field).toHaveValue('reviewer export');
    await page.keyboard.press('Escape');
    await expect(shortcut).toBeFocused();
    await expect(page).toHaveURL(start);
    expect(readFileSync(journal)).toEqual(before);
  });
});

test('one handoff opens directly and an offer does not count as acceptance', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await run(page, async ({ base, journal }) => {
    const before = readFileSync(journal);
    await page.goto(base + '/?view=first');
    const shortcut = page.getByRole('button', { name: '1 handoff', exact: true });
    await expect(shortcut).toBeInViewport({ timeout: 20000 });
    await shortcut.click();
    const detail = page.getByRole('dialog', { name: 'Work handoff' });
    await expect(detail).toContainText('Awaiting acceptance');
    await expect(detail.getByRole('group', { name: 'Handoff events' })).not.toContainText('Accepted by');
    await expect(detail.getByRole('button', { name: 'Back', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(shortcut).toBeFocused();
    expect(readFileSync(journal)).toEqual(before);
  });
});

test('a missing reading, last known handoff and restored assignment are distinguishable', async ({ page }) => {
  await run(page, async ({ base, journal, accept }) => {
    const config = join(dirname(journal), 'policy.json');
    const policy = readFileSync(config);
    const reload = page.getByRole('button', { name: 'Refresh data', exact: true });
    const shortcut = page.getByRole('button', { name: '1 handoff', exact: true });
    try {
      writeFileSync(config, '{');
      await page.goto(base + '/?view=first');
      await expect(page.getByText('Handoffs unavailable')).toBeVisible({ timeout: 20000 });
      await expect(shortcut).toHaveCount(0);
      writeFileSync(config, policy);
      await reload.click();
      await expect(shortcut).toBeVisible();
      writeFileSync(config, '{');
      await reload.click();
      const prior = page.getByRole('button', { name: 'Last known · 1 handoff' });
      await prior.click();
      const detail = page.getByRole('dialog', { name: 'Work handoff' });
      await expect(detail.getByRole('status')).toContainText('Refresh failed');
      await expect(detail).toContainText('Awaiting acceptance');
      await page.keyboard.press('Escape');
      writeFileSync(config, policy);
      accept();
      const accepted = readFileSync(journal);
      await reload.click();
      await shortcut.click();
      await expect(detail.getByRole('group', { name: 'Handoff events' })).toContainText('Accepted byreviewer');
      await expect(detail).not.toContainText('Refresh failed');
      expect(readFileSync(journal)).toEqual(accepted);
    } finally {
      writeFileSync(config, policy);
    }
  });
});
