// OV-008 Check whether work can fit (Capacity). Right answer: slots used/total and each seat window from its source;
// the binding limit (smallest remaining window) is stated apart from dispatch eligibility (launchable count).
import { expect, test } from '@playwright/test';
import { DENIED, KEPT, NO_FIGURES, UNAVAILABLE, fleet, keptThenLost, main, text, visit, want } from './helpers.js';

test('OV-008-a slots used and total equal the stratum source', async ({ page }) => {
  await visit(page, 'capacity');
  const t = await text(main(page));
  expect(t).toMatch(new RegExp('\\b' + want.slots.used + ' ?/ ?' + want.slots.total + '\\b'));
});

test('OV-008-b each active seat shows its 5h and 7d window; the retired seat is excluded from the figures', async ({ page }) => {
  await visit(page, 'capacity');
  await expect(page.getByTestId('overview-seat')).toHaveCount(want.activeSeats.length);
  const t = await text(main(page));
  for (const b of want.activeSeats.filter((x) => typeof x.fiveH.left === 'number' && typeof x.sevenD.left === 'number')) {
    expect(t).toContain(b.fiveH.left + '%');
    expect(t).toContain(b.sevenD.left + '%');
  }
  await expect(page.getByTestId('overview-seats-retired')).toBeVisible();
});

test('OV-008-c the binding limit names the seat, window and remaining figure from the source', async ({ page }) => {
  await visit(page, 'capacity');
  const b = page.getByTestId('capacity-binding');
  await expect(b).toContainText(want.limit.seat.replace(/^seat/i, '') );
  await expect(b).toContainText(want.limit.window);
  await expect(b).toContainText(String(want.limit.left));
});

test('OV-008-d the binding limit is shown apart from dispatch eligibility, and eligibility equals the cadence count', async ({ page }) => {
  await visit(page, 'capacity');
  const el = page.getByTestId('capacity-eligibility');
  await expect(el).toContainText(String(want.launchable));
  const bind = await page.getByTestId('capacity-binding').evaluate((n) => n.id || n.dataset.testid);
  const same = await page.evaluate(() => document.querySelector('[data-testid=capacity-binding]')?.contains(document.querySelector('[data-testid=capacity-eligibility]')));
  expect(same).toBe(false);
  expect(bind).toBeTruthy();
});

test('OV-008-e empty: no seats and no jobs says nothing is reported, with no zero totals', async ({ page }) => {
  await visit(page, 'capacity', 'empty');
  const t = await text(main(page));
  expect(t).toMatch(/no (seats|capacity|jobs)[^.]*(reported|recorded)|nothing (is )?reported/i);
  expect(t).not.toMatch(NO_FIGURES);
});

test('OV-008-f denied: capacity says access refused and shows no figures', async ({ page }) => {
  await visit(page, 'capacity', 'denied');
  const t = await text(main(page));
  expect(t).toMatch(DENIED);
  expect(t).not.toMatch(new RegExp('\\b' + want.slots.used + ' ?/ ?' + want.slots.total + '\\b'));
});

test('OV-008-g stale: kept figures say they are the last known reading', async ({ page }) => {
  await keptThenLost(page, 'capacity', 'offline');
  const t = await text(main(page));
  expect(t).toMatch(KEPT);
  expect(t).toMatch(new RegExp('\\b' + want.slots.used + ' ?/ ?' + want.slots.total + '\\b'));
});

test('OV-008-h offline with no earlier reading: unavailable, never 0 / 0', async ({ page }) => {
  await visit(page, 'capacity', 'offline');
  const t = await text(main(page));
  expect(t).toMatch(UNAVAILABLE);
  expect(t).not.toMatch(/\b0 ?\/ ?0\b/);
  expect(fleet).toBeTruthy();
});
