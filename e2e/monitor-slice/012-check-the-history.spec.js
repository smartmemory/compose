// OV-012 Check the history of an effort. Right answer: moments newest first with source links; moments with no date
// say "time not recorded" and are marked inferred; an effort with no moments says so.
import { expect, test } from '@playwright/test';
import { DENIED, KEPT, UNAVAILABLE, efforts, hhmm, keptThenLost, main, text, visit } from './helpers.js';

const alpha = efforts.efforts[0];
const billing = efforts.efforts.find((e) => e.id === 'unit:billing');
const dated = alpha.beats.filter((b) => b.at).sort((a, b) => b.at.localeCompare(a.at));
const undated = alpha.beats.filter((b) => !b.at);
async function open(page, e) {
  await visit(page, 'work');
  await page.getByTestId('overview-effort-' + e.id).click();
  return page.getByTestId('overview-effort-history');
}

test('OV-012-a dated moments run newest first, each with its time', async ({ page }) => {
  const h = await open(page, alpha);
  const t = await text(h);
  const at = dated.map((b) => t.indexOf(b.text));
  expect(at.every((i) => i >= 0)).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
  await expect(h).toContainText(hhmm(dated[0].at));
});

test('OV-012-b each moment links to its source record', async ({ page }) => {
  const h = await open(page, alpha);
  for (const b of alpha.beats) await expect(h).toContainText(b.cite);
  expect(await h.locator('a, button[data-cite], [data-testid=source-cite]').count()).toBeGreaterThanOrEqual(alpha.beats.length);
});

test('OV-012-c an undated moment says "time not recorded" and is marked as inferred, after the dated ones', async ({ page }) => {
  const h = await open(page, alpha);
  const t = await text(h);
  expect(t).toMatch(/time not recorded/i);
  expect(t).toMatch(/inferred|not dated by its source/i);
  expect(t.indexOf(undated[0].text)).toBeGreaterThan(t.indexOf(dated[dated.length - 1].text));
});

test('OV-012-d an effort with no moments says so and invents none', async ({ page }) => {
  const h = await open(page, billing);
  await expect(h).toContainText('No moments are recorded for this effort yet.');
});

test('OV-012-e empty: no efforts, so no history to open', async ({ page }) => {
  await visit(page, 'work', 'empty');
  await expect(page.getByTestId('overview-effort-history')).toHaveCount(0);
  expect(await text(main(page))).toMatch(/no (work|efforts)/i);
});

test('OV-012-f denied: history is not shown, access refused named', async ({ page }) => {
  await visit(page, 'work', 'denied');
  expect(await text(main(page))).toMatch(DENIED);
  await expect(page.getByTestId('overview-effort-history')).toHaveCount(0);
});

test('OV-012-g stale: a kept history still shows its moments and says it is last known', async ({ page }) => {
  await visit(page, 'work');
  await page.getByTestId('overview-effort-' + alpha.id).click();
  await keptThenLost(page, 'work', 'offline');
  const t = await text(main(page));
  expect(t).toMatch(KEPT);
  expect(t).toContain(alpha.beats[0].text);
});

test('OV-012-h offline with no earlier reading: unavailable, no moments', async ({ page }) => {
  await visit(page, 'work', 'offline');
  const t = await text(main(page));
  expect(t).toMatch(UNAVAILABLE);
  expect(t).not.toContain(alpha.beats[0].text);
});
