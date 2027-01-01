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

test('006 initiatives compare, and their records show times in the app form', async ({ page }) => {
  await page.goto(app.base + '/?view=first&tab=plan&initiative=all');
  const between = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Between initiatives' }) }).last();
  await expect(between.getByRole('button', { name: 'LAMP-1' }).first()).toBeVisible();
  const records = page.locator('summary').filter({ hasText: 'records to check' });
  await expect(records).toContainText('9 records to check');
  await records.focus(); await page.keyboard.press('Enter');
  const list = records.locator('xpath=..');
  await expect(list).toContainText('LAMP-1');
  await records.evaluate(e => e.scrollIntoView({ block: 'start' }));
  await shot(page, '006-records');
  // FAULT: machine UTC stamps are printed where the rest of the app shows local times.
  expect(await list.innerText()).not.toMatch(/\d{4}-\d\d-\d\dT\d\d:\d\d/);
});
