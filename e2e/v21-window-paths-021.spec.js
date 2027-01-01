// window-paths: real packaged server, real browser, disposable made-up data. Nothing is mocked.
import { test, expect } from '@playwright/test';
import { join } from 'node:path';
import { at, startProject } from '../test/helpers/v21-window-paths-project.js';

const shots = new URL('../../evidence/', import.meta.url).pathname;
const shot = (page, name) => page.screenshot({ path: join(shots, 'spec-' + name + '.png') });
const today = () => new Date().toLocaleDateString('sv-SE');
let app;
test.beforeAll(async () => { app = await startProject(); });
test.afterAll(() => app?.stop());
test.beforeEach(async ({ page }) => { page.setDefaultTimeout(20_000); await page.setViewportSize({ width: 1280, height: 900 }); });
test.afterEach(async ({ page }, info) => { if (info.status !== info.expectedStatus) await shot(page, 'fail-' + info.title.slice(0, 3) + '-' + info.line); });

const timeline = async page => {
  await page.goto(app.base + '/?view=day');
  await page.getByRole('button', { name: 'Lanes timeline', exact: true }).click();
  await expect(page.getByTestId('ribbon-svg')).toBeVisible();
};
const openLane = async (page, lane) => {
  await page.locator('[data-testid=ribbon-svg] text').filter({ hasText: new RegExp('^' + lane + '$') }).first().click();
  await expect(page.getByTestId('lane-drawer')).toBeVisible();
};

const type = async (page, field, date, hh, mm, ap) => {
  const [y, m, d] = date.split('-');
  const box = await field.boundingBox();
  await page.mouse.click(box.x + 14, box.y + box.height / 2);
  for (const part of [m, d, y]) await page.keyboard.type(part);
  await page.keyboard.press('ArrowRight');
  for (const part of [hh, mm, ap]) await page.keyboard.type(part);
  await field.blur();
};
const marks = page => page.getByTestId('ribbon-svg').evaluate(s => [...s.querySelectorAll('[aria-label]')].map(n => n.getAttribute('aria-label')).join(' | '));

test('021 exact times keep known events in and out of the window', async ({ page }) => {
  await timeline(page);
  await page.getByTestId('ribbon-title-button').click();
  const start = page.getByTestId('range-start'), end = page.getByTestId('range-end');
  const yesterday = at(-1, 12).slice(0, 10);
  await type(page, start, yesterday, '03', '00', 'p');
  await type(page, end, yesterday, '05', '00', 'p');
  await expect(start).toHaveValue(yesterday + 'T15:00');
  await expect(end).toHaveValue(yesterday + 'T17:00');
  await expect.poll(() => marks(page)).toContain('Audit storage region');
  expect(await marks(page)).not.toContain('Export invoices');
  await shot(page, '021-exact');
  await type(page, end, at(-2, 12).slice(0, 10), '05', '00', 'p');
  await expect(page.getByTestId('range-clamp')).toBeVisible();
  await page.getByTestId('range-now').click();
  await expect(page.getByTestId('range-now')).toHaveAttribute('aria-pressed', 'true');
});
test('021 a lane without an estimate gives the true reason', async ({ page }) => {
  await timeline(page);
  await openLane(page, 'build');
  const drawer = page.getByTestId('lane-drawer');
  await expect(drawer).toContainText('no estimate profile for build');
  await shot(page, '021-no-estimate');
  // FAULT: the headline blames a sample count (n<10) that was never taken.
  await expect(drawer).not.toContainText('(n<10)');
});
