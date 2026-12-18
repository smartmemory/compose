// OV-002 Find the work behind a number. Right answer: every number on home opens exactly the records it counts, and
// from a step the user reaches the exact attempt and returns to where they were.
import { expect, test } from '@playwright/test';
import { DENIED, KEPT, NO_FIGURES, UNAVAILABLE, efforts, hhmm, keptThenLost, main, text, visit, want } from './helpers.js';

test('OV-002-a "held efforts" opens the efforts it counts, and only those', async ({ page }) => {
  await visit(page, 'home');
  await page.getByRole('button', { name: new RegExp(want.heldEfforts.length + ' held effort') }).click();
  const names = await page.locator('[data-testid^="overview-effort-"]:not([data-testid="overview-effort-id"]):not([data-testid="overview-effort-line"])').allInnerTexts();
  const shown = names.map((n) => n.split('\n')[0].trim()).sort();
  expect(shown).toEqual(want.heldEfforts.map((e) => e.name).sort());
  await expect(main(page).locator('h2 .number').first()).toHaveText(String(want.heldEfforts.length));
});

test('OV-002-b "held steps" is a control that lists the steps it counts with their effort', async ({ page }) => {
  await visit(page, 'home');
  await page.getByRole('button', { name: new RegExp(want.heldSteps.length + ' held step') }).click();
  const t = await text(main(page));
  for (const s of want.heldSteps) {
    expect(t).toContain(s.name);
    expect(t).toContain(s.effort.name);
  }
});

test('OV-002-c a step opens its exact attempt (the unit named in the record)', async ({ page }) => {
  await visit(page, 'work');
  const step = want.heldSteps[0];
  await page.getByTestId('overview-effort-' + step.effort.id).click();
  await page.getByRole('button', { name: new RegExp(step.name) }).click();
  const attempt = page.getByTestId('overview-step-attempt');
  await expect(attempt).toContainText(step.today.unit);
});

test('OV-002-d closing a step returns to the effort drawer at the same scroll position', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 420 });
  await visit(page, 'work');
  const e = want.heldEfforts[0];
  await page.getByTestId('overview-effort-' + e.id).click();
  const drawer = page.getByTestId('overview-drawer');
  await drawer.evaluate((d) => { d.scrollTop = d.scrollHeight; });
  const before = await drawer.evaluate((d) => d.scrollTop);
  expect(before).toBeGreaterThan(0); // the control is only meaningful if the drawer scrolls
  await drawer.getByRole('button', { name: new RegExp(e.pieces[3].name) }).click();
  await drawer.getByRole('button', { name: /back/i }).click();
  expect(await drawer.evaluate((d) => d.scrollTop)).toBe(before);
});

test('OV-002-e empty: the work list says no work is recorded, not "no matching efforts"', async ({ page }) => {
  await visit(page, 'work', 'empty');
  const t = await text(main(page));
  expect(t).toMatch(/no (work|efforts) (is |are )?recorded/i);
  expect(t).not.toMatch(/no matching/i);
  expect(t).not.toMatch(UNAVAILABLE);
});

test('OV-002-f denied: no work list, access refused named', async ({ page }) => {
  await visit(page, 'work', 'denied');
  const t = await text(main(page));
  expect(t).toMatch(DENIED);
  expect(t).not.toContain(efforts.efforts[0].name);
});

test('OV-002-g stale: the kept list still names its work and says when it was read', async ({ page }) => {
  await keptThenLost(page, 'work', 'offline');
  const t = await text(main(page));
  expect(t).toContain(efforts.efforts[0].name);
  expect(t).toMatch(KEPT);
  expect(t).toContain(hhmm(efforts.asOf));
});

test('OV-002-h offline with no earlier reading: no list, says it cannot read', async ({ page }) => {
  await visit(page, 'work', 'offline');
  const t = await text(main(page));
  expect(t).toMatch(UNAVAILABLE);
  expect(t).not.toContain(efforts.efforts[0].name);
  expect(t).not.toMatch(NO_FIGURES);
});
