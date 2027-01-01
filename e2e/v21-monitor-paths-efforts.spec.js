// v21 workflows 003 (trace one effort), 012 (effort history), 013 (path as rows), 014 (draft a shortlist),
// run on the packaged page against a disposable ops tree. Every flow is read only.
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { test, expect } from '@playwright/test';
import { effortsOps, ledger, save } from '../test/helpers/v21-monitor-paths-ops.js';
import { serve, watch, proveServed } from '../test/helpers/v21-monitor-paths-server.js';

const shot = (page, name) => page.screenshot({ path: resolve('../shots', name + '.png') });
let app;
test.beforeAll(async () => {
  app = await serve('mp-efforts', sb => {
    const fixture = effortsOps(sb);
    ledger(sb.ws, [
      { hoursAgo: 30, text: 'MP-ALONE-8 started on the first fixture' },
      { hoursAgo: 3, text: 'MP-ALONE-8 held: fixture missing' },
      { hoursAgo: 28, text: 'MP-WAVE started' },
      { hoursAgo: 5, text: 'MP-EXTRACT-1 LANDED' },
    ]);
    return fixture;
  });
});
test.afterAll(async () => { await app?.stop(); });

const open = async (page, tab) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  page.setDefaultTimeout(15_000);
  await page.goto(app.base + '/?view=first&tab=' + tab);
};
const dialog = page => page.getByRole('dialog').last();

test('served page is this commit', async () => {
  const proof = await proveServed(app.base);
  console.log('SERVED', JSON.stringify(proof));
});

test('012 effort panel lists moments newest first; Day history opens for a one-unit effort', async ({ page }) => {
  const seen = watch(page);
  await open(page, 'work');
  await page.getByTestId('overview-effort-MP-WAVE').click();
  const moments = dialog(page).getByTestId('overview-history-moment');
  await expect(moments.first()).toBeVisible();
  const times = await moments.locator('time').evaluateAll(nodes => nodes.map(n => n.getAttribute('datetime')));
  console.log('012 wave moments', JSON.stringify(await moments.allInnerTexts()));
  expect(times.length).toBeGreaterThan(1);
  expect(times).toEqual([...times].sort().reverse());
  await moments.first().scrollIntoViewIfNeeded();
  await shot(page, '012-wave-history');
  await page.keyboard.press('Escape');
  await page.getByTestId('overview-effort-unit:MP-ALONE-8').click();
  await expect(moments).toHaveCount(2);
  await expect(moments.nth(0)).toContainText('fixture missing');
  await expect(moments.nth(1)).toContainText('first fixture');
  await shot(page, '012-unit-history');
  await dialog(page).getByTestId('overview-day-history').click();
  await page.waitForTimeout(3000);
  console.log('012 day text', (await page.locator('body').innerText()).split('\n').filter(l => /MP-ALONE|activity|items ·/.test(l)).join(' | '));
  console.log('012 day url', page.url().replace(app.base, ''));
  await shot(page, '012-day');
  await expect(page.locator('body')).toContainText('MP-ALONE-8');
  await page.goBack();
  await expect(page.getByTestId('overview-effort-unit:MP-ALONE-8')).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, '012-after-back');
  expect(seen).toEqual({ writes: [], faults: [] });
});

test('003 and 013 the same step opens from diagram and row, cycles are linked, Back returns', async ({ page }) => {
  const seen = watch(page);
  await open(page, 'plan');
  await page.getByLabel('Select effort for dependency path').selectOption('MP-WAVE');
  await shot(page, '003-graph');
  await page.locator('.canvas button[data-step="MP-WAVE#clean"]').click();
  await expect(dialog(page)).toContainText('MP-CLEAN-2');
  await expect(dialog(page)).toContainText('ready to start');
  await shot(page, '003-step-from-diagram');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'List', exact: true }).click();
  const rows = page.locator('.pathRows');
  await expect(rows.first()).toBeVisible();
  const row = rows.locator('button[data-step="MP-WAVE#clean"]');
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  await expect(row).toContainText('After MP-EXTRACT-1');
  await row.press('Enter');
  await expect(dialog(page)).toContainText('MP-CLEAN-2');
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  await expect(page.getByText('Cannot order 2 linked items. Check for cycles in the source.')).toBeVisible();
  const loop = page.locator('.pathRows button[data-step="MP-WAVE#loopa"]');
  await expect(loop).toContainText('After MP-LOOPB-6');
  await loop.click();
  await expect(dialog(page)).toContainText('MP-LOOPA-5');
  await expect(dialog(page)).toContainText('waits on MP-LOOPB-6');
  await shot(page, '003-cycle-step');
  await page.keyboard.press('Escape');
  await page.getByText('items without links inside this effort').click();
  await page.locator('.pathRows button[data-step="MP-WAVE#solo"]').click();
  await expect(dialog(page)).toContainText('MP-SOLO-7');
  await page.keyboard.press('Escape');
  await shot(page, '013-rows');
  await page.getByRole('button', { name: 'Graph', exact: true }).click();
  await expect(page.locator('.canvas')).toBeVisible();
  // Only ready steps are offered for an effort scope.
  await page.getByTestId('plan-scope-picker').selectOption('MP-WAVE');
  const offers = page.getByTestId('plan-offer');
  await expect(offers).toHaveCount(3);
  expect((await offers.locator('.textButton').allInnerTexts()).map(s => s.trim()).sort()).toEqual(['MP-CLEAN-2', 'MP-PARSE-3', 'MP-SOLO-7']);
  await page.getByTestId('plan-next').scrollIntoViewIfNeeded();
  await shot(page, '003-offers');
  expect(seen).toEqual({ writes: [], faults: [] });
});

test('013 the effort panel and a step view switch both ways', async ({ page }) => {
  const seen = watch(page);
  await open(page, 'work');
  await page.getByTestId('overview-effort-MP-WAVE').click();
  await dialog(page).getByRole('button', { name: /MP-PUBLISH-4/ }).first().click();
  await expect(dialog(page)).toContainText('waits on MP-CLEAN-2, MP-PARSE-3');
  await shot(page, '013-step-from-effort');
  await dialog(page).getByRole('button', { name: 'Back', exact: true }).click();
  await expect(dialog(page).getByLabel('Find step')).toBeVisible();
  await dialog(page).getByRole('button', { name: /See dependencies/ }).click();
  await expect(page.getByLabel('Select effort for dependency path')).toHaveValue('MP-WAVE');
  await shot(page, '013-see-dependencies');
  expect(seen).toEqual({ writes: [], faults: [] });
});

test('014 drafts are per scope, removable, and rechecked when the source changes', async ({ page }) => {
  const seen = watch(page);
  const run = join(app.fixture.flows, 'mp-run.json');
  const original = readFileSync(run, 'utf8');
  await open(page, 'plan');
  const picker = page.getByTestId('plan-scope-picker');
  const drafted = page.getByTestId('plan-draft-row');
  const add = name => page.getByTestId('plan-offer').filter({ hasText: name }).getByRole('button', { name: 'Add to plan' }).click();
  await picker.selectOption('MP-WAVE');
  await add('MP-CLEAN-2');
  await add('MP-PARSE-3');
  await expect(drafted).toHaveCount(2);
  await drafted.filter({ hasText: 'MP-PARSE-3' }).getByRole('button', { name: 'Remove' }).click();
  await expect(drafted).toHaveCount(1);
  await expect(page.getByTestId('plan-offer').filter({ hasText: 'MP-PARSE-3' })).toHaveCount(1);
  await picker.selectOption('MP-OTHER');
  await expect(drafted).toHaveCount(0);
  await add('MP-EXPORT-9');
  await expect(drafted).toHaveText(/1\. MP-EXPORT-9/);
  await picker.selectOption('MP-WAVE');
  await expect(drafted).toHaveText(/1\. MP-CLEAN-2/);
  await page.getByTestId('plan-next').scrollIntoViewIfNeeded();
  await shot(page, '014-draft');
  try {
    const changed = JSON.parse(original);
    changed.steps.extract.status = 'running';
    save(run, changed);
    // The page rereads on its own, every 30 seconds.
    await expect(drafted).toContainText('no longer offered: waits on MP-EXTRACT-1', { timeout: 75_000 });
    await shot(page, '014-rechecked');
    changed.steps.extract.status = 'succeeded';
    changed.steps.clean.status = 'succeeded';
    changed.steps.clean.attempts = [{ attempt: 1, at: new Date().toISOString() }];
    save(run, changed);
    await expect(drafted).not.toContainText('waits on MP-EXTRACT-1', { timeout: 75_000 });
    console.log('014 drafted step after it finished:', await drafted.innerText());
    await shot(page, '014-finished');
  } finally { save(run, original); }
  expect(seen).toEqual({ writes: [], faults: [] });
});

// APP FAULT (stays red): a drafted step that finished is still in the scope's reading, but the draft shows its
// internal id and says it is no longer there (src/overview/PlanNext.jsx names only offered and not-offered steps).
test('014 FAULT a drafted step that finished keeps its name and is not called missing', async ({ page }) => {
  const run = join(app.fixture.flows, 'mp-run.json');
  const original = readFileSync(run, 'utf8');
  await open(page, 'plan');
  await page.getByTestId('plan-scope-picker').selectOption('MP-WAVE');
  await page.getByTestId('plan-offer').filter({ hasText: 'MP-CLEAN-2' }).getByRole('button', { name: 'Add to plan' }).click();
  const drafted = page.getByTestId('plan-draft-row');
  await expect(drafted).toHaveText(/1\. MP-CLEAN-2/);
  try {
    const changed = JSON.parse(original);
    changed.steps.clean.status = 'succeeded';
    changed.steps.clean.attempts = [{ attempt: 1, at: new Date().toISOString() }];
    save(run, changed);
    await expect(page.locator('.canvas button[data-step="MP-WAVE#clean"]')).toHaveAttribute('aria-label', /Done/, { timeout: 75_000 });
    await drafted.scrollIntoViewIfNeeded();
    await shot(page, '014-FAULT-finished-draft');
    await expect(drafted).toContainText('MP-CLEAN-2');
    await expect(drafted).not.toContainText("no longer in this scope's reading");
  } finally { save(run, original); }
});
