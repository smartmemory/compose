// Queue holds and workflow holds are separate observations. Inspecting a
// workflow step does not dispatch, answer, retry or change its assignment.
import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { project, date, format } from './decision-project.mjs';

const held = page => page.getByRole('group', { name: 'Project attention' }).getByRole('button', { name: '1 held step' });

test('a decision can take priority over a held effort without hiding its failed step', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await project(page, async ({ drawer, queue, run }) => {
    const before = [queue, run].map(path => readFileSync(path));
    const count = held(page);
    await expect(count).toBeVisible({ timeout: 20000 });
    await expect(count.locator('..')).toContainText('0 held efforts');
    await count.press('Enter');
    await expect(drawer).toHaveAccessibleName('Step');
    await expect(drawer).toContainText('Export account balances');
    await expect(drawer).toContainText('the step failed in the Stratum run');
    await expect(drawer).toContainText('Attempt 2');
    await expect(drawer).toContainText('Which cutoff date?');
    await expect(drawer).toContainText('Which format should we ship?');
    await page.keyboard.press('Escape');
    await expect(count).toBeFocused();
    expect([queue, run].map(path => readFileSync(path))).toEqual(before);
  }, { openTask: false });
});

function addSecond({ ops, flows, claims, add }) {
  add(date);
  add(format);
  const work = join(ops, 'units', 'TEST-BOOKS');
  const unit = join(ops, 'units', 'TEST-IMPORT-1');
  mkdirSync(work);
  mkdirSync(unit);
  writeFileSync(join(unit, 'brief.md'), '# Check inventory totals\n');
  writeFileSync(join(work, 'wave.stratum.yaml'), JSON.stringify({
    flows: { wave: { steps: [{ id: 'export', do: 'BUILD unit=TEST-IMPORT-1' }] } },
  }));
  writeFileSync(join(claims, 'TEST-BOOKS.json'), JSON.stringify({ wave: 'TEST-BOOKS', run_id: 'test-books', claims: {} }));
  writeFileSync(join(flows, 'test-books.json'), JSON.stringify({ id: 'test-books', steps: {
    export: { status: 'failed', attempts: [{ attempt: 5, at: new Date(Date.now() - 100000).toISOString() }] },
  } }));
}

test('the held step chooser keeps the search, selected step and keyboard return across efforts', async ({ page }) => {
  await project(page, async ({ drawer, queue, run }) => {
    const start = page.url();
    const paths = [queue, run, join(run, '..', 'test-books.json')];
    const before = paths.map(path => readFileSync(path));
    const count = page.getByRole('button', { name: '2 held steps' });
    await expect(count).toBeVisible({ timeout: 20000 });
    await count.click();
    await expect(drawer).toHaveAccessibleName('Held steps');
    const find = drawer.getByRole('searchbox', { name: 'Find a held step' });
    await expect(find).toBeFocused();
    await expect(drawer).toContainText('Export account balances');
    await expect(drawer).toContainText('Check inventory totals');
    await find.fill('IMPORT-1');
    await expect(drawer).not.toContainText('Export account balances');
    const chosen = drawer.getByRole('button', { name: /Check inventory totals/ });
    await chosen.press('Enter');
    await expect(drawer).toHaveAccessibleName('Step');
    await expect(drawer).toContainText('Attempt 5');
    await expect(drawer).toContainText('Run test-books');
    await expect(drawer).not.toContainText('Which format');
    await drawer.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(find).toHaveValue('IMPORT-1');
    await expect(chosen).toBeFocused();
    await drawer.getByRole('button', { name: 'Close', exact: true }).press('Enter');
    await expect(count).toBeFocused();
    await expect(page).toHaveURL(start);
    expect(paths.map(path => readFileSync(path))).toEqual(before);
  }, { openTask: false, prepare: addSecond });
});

test('after an answer, Return to task and Back restore the filtered held steps and the same attempt', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await project(page, async ({ drawer, run, read }) => {
    const before = readFileSync(run);
    const count = page.getByRole('button', { name: '2 held steps' });
    await expect(count).toBeVisible({ timeout: 20000 });
    await count.press('Enter');
    const find = drawer.getByRole('searchbox', { name: 'Find a held step' });
    await find.fill('export account');
    const selected = drawer.getByRole('button', { name: /Export account balances/ });
    await selected.press('Enter');
    await drawer.getByRole('button', { name: /Which format/ }).click();
    const form = page.getByTestId('ask-test-format');
    await form.getByRole('button', { name: 'PDF' }).click();
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(form).toHaveCount(0);
    await page.getByRole('button', { name: 'Return to task' }).click();
    await expect(drawer.getByRole('region', { name: 'Decision outcome' })).toContainText('PDF');
    await expect(drawer).toContainText('Attempt 2');
    await expect(drawer).toContainText('Which cutoff date?');
    const back = drawer.getByRole('button', { name: 'Back', exact: true });
    await expect(back).toBeVisible();
    await back.click();
    await expect(find).toHaveValue('export account');
    await expect(selected).toBeFocused();
    await expect(drawer.getByRole('button', { name: /Check inventory totals/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(count).toBeFocused();
    expect(read().filter(row => row.status === 'closed').map(row => row.id)).toEqual(['test-format']);
    expect(readFileSync(run)).toEqual(before);
  }, { openTask: false, prepare: addSecond });
});
