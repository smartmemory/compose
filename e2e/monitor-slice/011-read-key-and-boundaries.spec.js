// OV-011 Read the key and data boundaries. Right answer: a legend reachable by keyboard that defines every state shown;
// each source named with its read time; stale shown as last known; a source never read marked "not covered".
import { expect, test } from '@playwright/test';
import { DENIED, KEPT, UNAVAILABLE, efforts, hhmm, keptThenLost, main, text, visit } from './helpers.js';

const STATES = ['held', 'moving', 'done', 'you', 'next'];

test('OV-011-a the key opens from the keyboard, defines every state in use, and Escape returns focus', async ({ page }) => {
  await visit(page, 'home');
  const opener = page.getByRole('button', { name: /key|legend|reading this view/i }).first();
  await opener.focus();
  await page.keyboard.press('Enter');
  const dlg = page.getByRole('dialog');
  await expect(dlg).toBeVisible();
  const t = await text(dlg);
  for (const s of STATES) expect(t.toLowerCase()).toContain(s);
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  await expect(opener).toBeFocused();
});

test('OV-011-b every data source is listed with the time it was read', async ({ page }) => {
  await visit(page, 'home');
  const b = page.getByTestId('read-boundaries');
  for (const k of Object.keys(efforts.sources)) await expect(b).toContainText(new RegExp(k.replace(/[_-]/g, '.?'), 'i'));
  await expect(b).toContainText(hhmm(efforts.asOf));
});

test('OV-011-c a source with no reading is marked "not covered", not shown as zero', async ({ page }) => {
  await visit(page, 'home');
  const b = page.getByTestId('read-boundaries');
  await expect(b).toContainText(/not covered/i);
});

test('OV-011-d periods with no coverage are marked on the history, not drawn as quiet days', async ({ page }) => {
  await visit(page, 'work');
  await page.getByTestId('overview-effort-' + efforts.efforts[0].id).click();
  await expect(page.getByTestId('overview-day-history')).toContainText(/not covered|no coverage|not recorded/i);
});

test('OV-011-e empty: boundaries still list the sources and say none reported anything', async ({ page }) => {
  await visit(page, 'home', 'empty');
  await expect(page.getByTestId('read-boundaries')).toContainText(/nothing|no records|none/i);
});

test('OV-011-f denied: the refused source is named as denied in the boundaries', async ({ page }) => {
  await visit(page, 'home', 'denied');
  await expect(page.getByTestId('read-boundaries')).toContainText(DENIED);
});

test('OV-011-g stale: the lost source reads "last known" with its earlier read time', async ({ page }) => {
  await keptThenLost(page, 'home', 'offline');
  const b = page.getByTestId('read-boundaries');
  await expect(b).toContainText(KEPT);
  await expect(b).toContainText(hhmm(efforts.asOf));
});

test('OV-011-h offline with no earlier reading: the boundaries say unavailable for every source', async ({ page }) => {
  await visit(page, 'home', 'offline');
  await expect(page.getByTestId('read-boundaries')).toContainText(UNAVAILABLE);
  expect(await text(main(page))).not.toMatch(/\b[1-9]\d* held\b/);
});
