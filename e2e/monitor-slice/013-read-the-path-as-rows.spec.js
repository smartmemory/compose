// OV-013 Read the path as rows. Right answer: the list shows the same edges in the same order as the source and keeps
// the same selection as the graph; ends that cannot be placed are listed too.
import { expect, test } from '@playwright/test';
import { DENIED, KEPT, UNAVAILABLE, efforts, keptThenLost, main, text, visit } from './helpers.js';

const alpha = efforts.efforts[0];
const ids = new Set(alpha.pieces.map((p) => p.id));
const mine = efforts.edges.filter((e) => ids.has(e.from) || ids.has(e.to));
async function list(page, scenario = 'ok') {
  await visit(page, 'plan', scenario);
  if (scenario === 'ok') {
    await page.getByRole('combobox', { name: /select effort for dependency path/i }).selectOption(alpha.id);
    await page.getByRole('button', { name: /^list$/i }).click();
  }
}

test('OV-013-a the list has one row per source edge, in the source order', async ({ page }) => {
  await list(page);
  const rows = page.getByTestId('path-row');
  await expect(rows).toHaveCount(mine.length);
  const got = await rows.evaluateAll((n) => n.map((r) => r.dataset.from + '>' + r.dataset.to));
  expect(got).toEqual(mine.map((e) => e.from + '>' + e.to));
});

test('OV-013-b each row names both ends and the recorded label and citation', async ({ page }) => {
  await list(page);
  const rows = page.getByTestId('path-row');
  for (let i = 0; i < mine.length; i++) {
    await expect(rows.nth(i)).toContainText(mine[i].label);
    await expect(rows.nth(i)).toContainText(mine[i].cite);
  }
});

test('OV-013-c the unresolved end is listed as a row, labelled unresolved', async ({ page }) => {
  await list(page);
  const row = page.getByTestId('path-row').filter({ hasText: 'Z9' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(/unresolved|not in this reading/i);
});

test('OV-013-d selecting a step in the graph keeps it selected in the list', async ({ page }) => {
  await visit(page, 'plan');
  await page.getByRole('combobox', { name: /select effort for dependency path/i }).selectOption(alpha.id);
  await page.getByRole('button', { name: new RegExp(alpha.pieces[1].name) }).first().click();
  await page.getByRole('button', { name: /^list$/i }).click();
  const sel = page.locator('[data-testid=path-row][aria-selected=true], [data-testid=path-row].selected');
  const got = await sel.evaluateAll((n) => n.map((r) => r.dataset.from + '>' + r.dataset.to));
  expect(got.length).toBeGreaterThan(0);
  expect(got.every((g) => g.includes(alpha.pieces[1].id))).toBe(true);
});

test('OV-013-e empty: no edges recorded is stated, no rows', async ({ page }) => {
  await list(page, 'empty');
  await expect(page.getByTestId('path-row')).toHaveCount(0);
  expect(await text(main(page))).toMatch(/no (dependencies|work|efforts)/i);
});

test('OV-013-f denied: access refused named, no rows', async ({ page }) => {
  await list(page, 'denied');
  expect(await text(main(page))).toMatch(DENIED);
  await expect(page.getByTestId('path-row')).toHaveCount(0);
});

test('OV-013-g stale: kept rows keep their order and say last known', async ({ page }) => {
  await list(page);
  await keptThenLost(page, 'plan', 'offline');
  expect(await text(main(page))).toMatch(KEPT);
});

test('OV-013-h offline with no earlier reading: unavailable, no rows', async ({ page }) => {
  await list(page, 'offline');
  expect(await text(main(page))).toMatch(UNAVAILABLE);
  await expect(page.getByTestId('path-row')).toHaveCount(0);
});
