// Workflows 039, 040 and 041 in the built page: find on the Map, a block on Day, a feature's evidence.
import { expect, test } from '@playwright/test';
import { withApp } from '../test/helpers/v21-plan-paths-app.js';

// The Map rebuilds this derived cache from the roadmap text when it is read. Nothing else may differ.
const CACHE = '.compose/data/roadmap-records.json';
const onlyCache = (names) => expect(names.filter((name) => name !== CACHE)).toEqual([]);

async function mapTools(page, base) {
  await page.goto(base + '/?view=roadmap-map');
  await page.getByRole('button', { name: 'Map tools', exact: true }).click();
  await expect(page.locator('[data-roadmap-search]')).toBeVisible();
}

test('039 find a task, a feature and nothing in the whole roadmap by keyboard', async ({ page }) => {
  await withApp(page, '039', async ({ app, shot, writes, changes }) => {
    await mapTools(page, app.base);
    const box = page.locator('[data-roadmap-search]');
    await box.click();
    await page.keyboard.type('storage');
    await expect(page.locator('[data-find-match="task:EXPORT-STORE-1"]')).toHaveAttribute('aria-selected', 'true');
    await shot('1-match');
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-record-for="EXPORT-STORE-1"][aria-pressed="true"]')).toBeVisible();
    await expect(page.getByTestId('unit-record-panel')).toContainText('waiting for the region list');
    await expect(page).toHaveURL(/node=task:EXPORT-STORE-1&open=block:1&open=feature:EXPORT-STORE-1/);
    await shot('2-task-open');
    await box.fill('');
    await box.click();
    await page.keyboard.type('BILL-REFUND');
    await expect(page.locator('[data-find-match="feature:BILL-REFUND-1"]')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/node=feature:BILL-REFUND-1/);
    await expect(page.locator('[data-map-row="feature"][data-node-id="BILL-REFUND-1"]')).toBeInViewport();
    await expect(page.getByTestId('feature-panel')).toContainText('Refund a single invoice line');
    await shot('3-feature-in-other-block');
    // The feature is on the roadmap, listed and open: no warning may say otherwise. Soft, so the no-match step still runs.
    await expect.soft(page.locator('[data-map-gone]')).toHaveCount(0);
    await box.fill('zzzz-no-such-record');
    await expect(page.locator('[data-find-count]')).toHaveAttribute('data-find-count', '0');
    await shot('4-no-match');
    expect(writes).toEqual([]);
    onlyCache(changes());
  });
});

test('040 block panel, Show on Day, open a unit, clear the block, Back', async ({ page }) => {
  await withApp(page, '040', async ({ app, shot, writes, changes }) => {
    await mapTools(page, app.base);
    await page.locator('[data-block-for="1"]').click();
    const panel = page.getByTestId('block-panel');
    await expect(panel).toContainText('3 features');
    await expect(panel.getByTestId('block-stuck')).toContainText('EXPORT-STORE-1');
    await shot('1-block-panel');
    await panel.getByRole('button', { name: /Show on Day/ }).click();
    await expect(page).toHaveURL(/view=day.*block=1/);
    const line = page.getByTestId('day-block-filter');
    await expect(line).toContainText('2 items in block Regional exports');
    await page.getByRole('button', { name: 'List', exact: true }).click();
    await expect(page.getByRole('button', { name: /Receipt template/ })).toHaveCount(0);
    await page.getByRole('button', { name: /Pick the storage region/ }).click();
    await expect(page.getByText('report: VERDICT: NOT-DONE waiting for the region list')).toBeVisible();
    await shot('2-day-unit');
    await page.keyboard.press('Escape');
    await page.getByTestId('day-block-clear').click();
    await expect(page).not.toHaveURL(/block=/);
    await expect(page.getByRole('button', { name: /Receipt template/ })).toBeVisible();
    await shot('3-all-blocks');
    // Back walks to the Map with the block panel still named in the address.
    for (let i = 0; i < 6 && !/view=roadmap-map/.test(page.url()); i++) await page.goBack();
    await expect(page).toHaveURL(/node=block:1/);
    await expect(page.getByTestId('block-panel')).toContainText('Regional exports');
    await shot('4-back-on-map');
    expect(writes).toEqual([]);
    onlyCache(changes());
  });
});

test('041 feature panel to plan, unit and initiative, and back', async ({ page }) => {
  await withApp(page, '041', async ({ app, shot, writes, changes }) => {
    await mapTools(page, app.base);
    await page.locator('[data-map-row="block"][data-node-id="1"] button[aria-label="open"]').click();
    await page.locator('[data-feature-for="EXPORT-STORE-1"]').click();
    const panel = page.getByTestId('feature-panel');
    await expect(panel.getByTestId('feature-status')).toHaveText('in progress');
    await expect(panel.getByTestId('feature-block')).toHaveText('block 1 Regional exports');
    await expect(panel.getByTestId('feature-entry-text')).toContainText('### EXPORT-STORE-1');
    await panel.getByTestId('feature-plan-open').click();
    await expect(panel.getByTestId('feature-plan-text')).toContainText('Write the test for keep export files');
    await shot('1-panel-and-plan');
    await panel.getByTestId('feature-initiatives').getByRole('button').click();
    await expect(page).toHaveURL(/tab=plan.*initiative=EXPORT-NOTICE-1.*step=EXPORT-STORE-1/);
    await expect(page.getByRole('heading', { name: 'Regional exports ready' }).first()).toBeVisible();
    await shot('2-initiative');
    await page.goBack();
    await expect(page).toHaveURL(/node=feature:EXPORT-STORE-1/);
    await expect(panel.getByTestId('feature-initiatives').getByRole('button')).toBeFocused();
    await panel.getByTestId('feature-units').getByRole('button', { name: 'EXPORT-STORE-1' }).click();
    await expect(page.getByTestId('unit-record-panel')).toContainText('waiting for the region list');
    await shot('3-unit');
    // A finished feature with no work record says so, and claims no delivery.
    await page.locator('[data-feature-for="EXPORT-ACCOUNT-1"]').click();
    await expect(panel.getByTestId('feature-status')).toHaveText('complete');
    await expect(panel.getByTestId('feature-no-units')).toBeVisible();
    await expect(panel).not.toContainText(/deployed|released/i);
    await shot('4-complete-no-units');
    expect(writes).toEqual([]);
    onlyCache(changes());
  });
});
