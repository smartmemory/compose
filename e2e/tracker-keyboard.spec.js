// COMP-V21-1: the tracker list and its item detail without a mouse, on the packaged page.
import { test, expect } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, stopAll } from '../scripts/flows/flow-env.mjs';

const AT = '2027-01-01T00:00:00.000Z';
const item = (id, title, parentId) => ({ id, type: parentId ? 'task' : 'feature', title, status: 'planned', description: title,
  confidence: 0, phase: null, position: { x: 0, y: 0 }, createdAt: AT, updatedAt: AT, ...(parentId ? { parentId } : {}) });

/** A disposable project with one parent and one child record, served by this checkout and removed whatever happens. */
async function tracker(page, visit) {
  const sb = makeSandbox('test_tracker_keyboard');
  let server;
  try {
    mkdirSync(join(sb.ws, '.compose/data'), { recursive: true });
    writeFileSync(join(sb.ws, '.compose/compose.json'), JSON.stringify({ version: 2, workspaceId: 'test-tracker-keyboard',
      capabilities: { stratum: false, lifecycle: false, guard: false } }));
    writeFileSync(join(sb.ws, '.compose/data/vision-state.json'), JSON.stringify({ gates: [], connections: [],
      items: [item('i-parent', 'Open the store'), item('i-child', 'Count the stock', 'i-parent')] }));
    server = await startServer(sb);
    await page.goto(server.base + '/?view=tree');
    await expect(page.getByTestId('list-count')).toHaveText('2 tracked');
    await visit();
  } finally {
    stopAll(server?.child);
    sb.remove();
  }
}

test('a tracker row is reached by Tab, opened by Enter, and gets focus back when its detail closes', async ({ page }) => {
  await tracker(page, async () => {
    const panel = page.locator('[data-context-panel-open="true"]');
    const close = panel.locator('button:has(svg.lucide-x)').first();
    const row = page.locator('[data-item-id="i-child"]');
    const fold = page.getByRole('button', { name: 'Show what is inside Open the store' });
    const focused = () => page.evaluate(() => document.activeElement.getAttribute('data-item-id') || document.activeElement.tagName);

    // A button inside a row keeps its own key: Enter folds and opens nothing.
    await page.getByRole('button', { name: 'Hide what is inside Open the store' }).press('Enter');
    await expect(row).toHaveCount(0);
    await expect(panel).toHaveCount(0);
    await fold.press('Enter');

    await page.getByRole('textbox', { name: 'Search tracker items' }).focus();
    for (let i = 0; i < 20 && (await focused()) !== 'i-child'; i++) await page.keyboard.press('Tab');
    expect(await focused()).toBe('i-child');
    await page.keyboard.press('Enter');
    await expect(panel.getByTestId('item-detail-title')).toHaveText('Count the stock');
    await close.press('Enter');
    await expect(panel).toHaveCount(0);
    await expect(row).toBeFocused();

    // The mouse as before: a click opens, the fold button only folds, and closing moves no focus to a row.
    await row.click();
    await expect(panel.getByTestId('item-detail-title')).toHaveText('Count the stock');
    await close.click();
    await expect(panel).toHaveCount(0);
    expect(await focused()).toBe('BODY');
    await page.getByRole('button', { name: 'Hide what is inside Open the store' }).click();
    await expect(row).toHaveCount(0);
    await expect(panel).toHaveCount(0);
  });
});

test('the button that closes the item detail is named Close', async ({ page }) => {
  await tracker(page, async () => {
    const panel = page.locator('[data-context-panel-open="true"]');
    await page.locator('[data-item-id="i-child"]').click();
    await panel.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(panel).toHaveCount(0);
  });
});

test('closing detail returns to search when the opening row was filtered away', async ({ page }) => {
  await tracker(page, async () => {
    const row = page.locator('[data-item-id="i-child"]');
    await row.press('Enter');
    const panel = page.locator('[data-context-panel-open="true"]');
    await expect(panel.getByTestId('item-detail-title')).toHaveText('Count the stock');
    const search = page.getByRole('textbox', { name: 'Search tracker items' });
    await search.fill('no match');
    await expect(row).toHaveCount(0);
    await panel.getByRole('button', { name: 'Close', exact: true }).press('Enter');
    await expect(panel).toHaveCount(0);
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('no match');
  });
});
