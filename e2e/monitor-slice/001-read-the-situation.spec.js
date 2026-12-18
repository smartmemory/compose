// OV-001 Read the situation (Overview home). Right answer: the decisions waiting, the work that is held, and the one
// allowance that limits new work, read together at one observation time, each equal to its source record.
import { expect, test } from '@playwright/test';
import { DENIED, KEPT, NO_FIGURES, UNAVAILABLE, efforts, hhmm, keptThenLost, main, text, visit, want } from './helpers.js';

const situation = (page) => page.getByTestId('situation');

test('OV-001-a counts: decisions, held efforts and held steps equal the efforts feed', async ({ page }) => {
  await visit(page, 'home');
  const t = await text(main(page));
  expect(t).toContain(want.asks + ' awaiting your decision'); // efforts.waiting.length
  expect(t).toContain(want.heldEfforts.length + ' held effort'); // efforts with state held
  expect(t).toContain(want.heldSteps.length + ' held step'); // pieces with state held
});

test('OV-001-b the limiting allowance is named: the smallest remaining active seat window', async ({ page }) => {
  await visit(page, 'home');
  const t = await text(situation(page).getByTestId('situation-limit'));
  expect(t).toContain(want.limit.seat);
  expect(t).toContain(want.limit.window);
  expect(t).toContain(want.limit.left + '%');
});

test('OV-001-c decisions, work and allowance are stated at one observation time', async ({ page }) => {
  await visit(page, 'home');
  const t = await text(situation(page).getByTestId('situation-observed'));
  expect(t).toContain(hhmm(efforts.asOf));
  for (const part of ['situation-decisions', 'situation-work', 'situation-limit']) {
    await expect(situation(page).getByTestId(part)).toBeVisible();
  }
});

test('OV-001-d empty: says nothing is recorded, never unavailable or a count', async ({ page }) => {
  await visit(page, 'home', 'empty');
  const t = await text(situation(page));
  expect(t).toMatch(/no (work|efforts) (is |are )?recorded/i);
  expect(t).not.toMatch(UNAVAILABLE);
  expect(t).not.toMatch(NO_FIGURES);
});

test('OV-001-e denied: says access was refused and invents no figure', async ({ page }) => {
  await visit(page, 'home', 'denied');
  const t = await text(main(page));
  expect(t).toMatch(DENIED);
  expect(t).not.toMatch(NO_FIGURES);
  expect(t).not.toMatch(/\b0 (held|awaiting)/i);
});

test('OV-001-f stale: the kept reading is shown and labelled with its own read time', async ({ page }) => {
  await keptThenLost(page, 'home', 'offline');
  const t = await text(situation(page));
  expect(t).toMatch(KEPT);
  expect(t).toContain(hhmm(efforts.asOf));
  expect(t).toContain(want.asks + ' awaiting your decision');
});

test('OV-001-g offline with no earlier reading: says it cannot read, shows no figure and no zero', async ({ page }) => {
  await visit(page, 'home', 'offline');
  const t = await text(main(page));
  expect(t).toMatch(UNAVAILABLE);
  expect(t).not.toMatch(NO_FIGURES);
  expect(t).not.toMatch(/\b0 (held|awaiting|launchable)/i);
});
