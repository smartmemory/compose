// OV-003 Trace a single effort (Dependencies). Right answer: the chosen effort's steps in recorded order; for any step
// what it needed first and what it unlocks, each with its citation; ends that cannot be found stay visible.
import { expect, test } from '@playwright/test';
import { DENIED, KEPT, NO_FIGURES, UNAVAILABLE, efforts, keptThenLost, main, text, visit } from './helpers.js';

const alpha = efforts.efforts[0];
const step = (id) => alpha.pieces.find((p) => p.id === id);
const edgesOf = (id) => ({ before: efforts.edges.filter((x) => x.to === id), after: efforts.edges.filter((x) => x.from === id) });

async function openStep(page, id) {
  await visit(page, 'plan');
  await page.getByRole('combobox', { name: /select effort for dependency path/i }).selectOption(alpha.id);
  await page.getByRole('button', { name: new RegExp(step(id).name) }).first().click();
}

test('OV-003-a the chosen effort lists its steps and the recorded order between them', async ({ page }) => {
  await visit(page, 'plan');
  await page.getByRole('combobox', { name: /select effort for dependency path/i }).selectOption(alpha.id);
  const t = await text(main(page));
  for (const p of alpha.pieces) expect(t).toContain(p.name);
  await expect(page.locator('.paths svg path, .paths .edge, [data-testid=path-edge]')).toHaveCount(efforts.edges.filter((x) => alpha.pieces.some((p) => p.id === x.from) && alpha.pieces.some((p) => p.id === x.to)).length);
});

test('OV-003-b a step shows what it needed first and what it unlocks, with citations', async ({ page }) => {
  await openStep(page, 'A2');
  const d = page.getByTestId('overview-drawer');
  const { before, after } = edgesOf('A2');
  for (const e of before) {
    await expect(d.getByRole('heading', { name: /needed first|prerequisites/i })).toBeVisible();
    await expect(d).toContainText(step(e.from).name);
    await expect(d).toContainText(e.cite);
  }
  for (const e of after) {
    await expect(d).toContainText(step(e.to).name);
    await expect(d).toContainText(e.cite);
  }
  await expect(d.getByRole('heading', { name: /unlocks/i })).toBeVisible();
});

test('OV-003-c a link to a step not in this reading stays visible and is named unresolved', async ({ page }) => {
  await openStep(page, 'A4');
  const d = page.getByTestId('overview-drawer');
  await expect(d).toContainText('Z9');
  await expect(d).toContainText(/unresolved|not in this reading|not placed/i);
});

test('OV-003-d following a linked step opens that step and Back returns to this one', async ({ page }) => {
  await openStep(page, 'A2');
  const d = page.getByTestId('overview-drawer');
  await d.getByRole('button', { name: new RegExp(step('A3').name) }).click();
  await expect(d.getByRole('heading', { name: step('A3').name })).toBeVisible();
  await d.getByRole('button', { name: /back/i }).click();
  await expect(d.getByRole('heading', { name: step('A2').name })).toBeVisible();
});

test('OV-003-e empty: no recorded dependencies is stated as such', async ({ page }) => {
  await visit(page, 'plan', 'empty');
  const t = await text(main(page));
  expect(t).toMatch(/no (dependencies|work|efforts) (is |are )?(recorded|reported)/i);
  expect(t).not.toMatch(UNAVAILABLE);
});

test('OV-003-f denied: access refused named, no step shown', async ({ page }) => {
  await visit(page, 'plan', 'denied');
  const t = await text(main(page));
  expect(t).toMatch(DENIED);
  expect(t).not.toContain(alpha.pieces[0].name);
});

test('OV-003-g stale: the kept path still shows its steps and when it was read', async ({ page }) => {
  await keptThenLost(page, 'plan', 'offline');
  const t = await text(main(page));
  expect(t).toContain(alpha.pieces[0].name);
  expect(t).toMatch(KEPT);
});

test('OV-003-h offline with no earlier reading: says it cannot read, draws no path', async ({ page }) => {
  await visit(page, 'plan', 'offline');
  const t = await text(main(page));
  expect(t).toMatch(UNAVAILABLE);
  expect(t).not.toContain(alpha.pieces[0].name);
  expect(t).not.toMatch(NO_FIGURES);
});
