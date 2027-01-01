// Workflow 101: item -> drift or branch lineage -> compare snapshots -> artifact diff, and an answered approval's change.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { withApp } from '../test/helpers/v21-plan-paths-app.js';
import { prepareCompareProject, writeForkedSession, TOKEN } from '../test/helpers/v21-plan-paths-compare.js';
import { snapshot, changed } from '../test/helpers/v21-plan-paths-project.js';

const TITLE = 'Keep export files in the customer region';
const PLAN = 'docs/features/EXPORT-STORE-1/plan.md';
const state = (app) => JSON.parse(readFileSync(join(app.root, '.compose/data/vision-state.json'), 'utf8'));
const feature = (app) => state(app).items.find((item) => item.lifecycle?.featureCode === 'EXPORT-STORE-1');

const call = (page, method, url, data) => page.evaluate(async ([method, url, data, token]) => {
  const reply = await fetch(url, { method, body: data && JSON.stringify(data),
    headers: { 'Content-Type': 'application/json', 'x-compose-token': token } });
  return { status: reply.status, body: await reply.json() };
}, [method, url, data, TOKEN]);

/** The history a person would find: the feature moved to building, a changed plan up for approval, a forked agent session. */
async function seed(page, app) {
  await page.goto(app.base + '/?view=tree');
  await expect(page.getByText(TITLE).first()).toBeVisible();
  await expect.poll(() => feature(app)?.id).toBeTruthy();
  const { id } = feature(app);
  for (const targetPhase of ['blueprint', 'verification', 'plan', 'execute'])
    expect((await call(page, 'POST', '/api/vision/items/' + id + '/lifecycle/advance', { targetPhase, outcome: 'approved' })).status).toBe(200);
  mkdirSync(join(app.root, 'lib'), { recursive: true });
  writeFileSync(join(app.root, 'lib/region.js'), 'export const region = 1;\n');
  appendFileSync(join(app.root, PLAN), '3. Refuse an unknown region.\n');
  const gate = await call(page, 'POST', '/api/vision/gates',
    { flowId: 'plan-paths', stepId: 'plan_gate', itemId: id, artifact: PLAN, summary: 'Approve the changed export plan.' });
  expect(gate.status).toBe(201);
  writeForkedSession(app.root);
  await expect.poll(() => feature(app).lifecycle.lifecycle_ext?.branch_lineage?.branches.length, { timeout: 20_000 }).toBe(2);
  return { id, gateId: gate.body.id };
}

const openItem = async (page, app) => {
  await page.goto(app.base + '/?view=tree');
  await page.getByText(TITLE).first().click();
  await expect(page.getByTestId('branch-compare-toggle')).toBeEnabled();
};

const inCase = (page, body) => withApp(page, '101', async (context) => {
  const ids = await seed(context.page, context.app);
  context.writes.length = 0;
  const before = snapshot(context.app.root);
  await body({ ...context, ...ids, since: () => changed(before, snapshot(context.app.root)) });
}, { prepare: prepareCompareProject, height: 900 });

test('101 the item shows its drift alerts and both branches side by side, the page writing nothing', async ({ page }) => {
  await inCase(page, async ({ page, app, shot, writes, since }) => {
    const first = state(app);
    await openItem(page, app);
    await shot('1-item');
    await page.getByTestId('drift-ribbon-toggle').click();
    await expect(page.getByTestId('drift-axis-row-review_debt_drift')).toContainText('67%');
    await expect(page.getByTestId('drift-axis-row-path_drift')).toBeVisible();
    await page.getByTestId('branch-compare-toggle').click();
    await expect(page.getByTestId('branch-compare-unverified')).toContainText('Not verified.');
    await expect(page.getByText('3 / 0 / 0')).toBeVisible();
    await expect(page.getByText('2 / 1 / 0')).toBeVisible();
    await expect(page.getByText('600 / 130')).toHaveCount(2);
    await shot('2-drift-and-branches');
    expect(writes).toEqual([]);
    const differ = (a, b, path = '') => JSON.stringify(a) === JSON.stringify(b) ? []
      : a && b && typeof a === 'object' && typeof b === 'object' ? [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) => differ(a[key], b[key], path + '.' + key))
        : [path + ' ' + JSON.stringify(a)?.slice(0, 60) + ' -> ' + JSON.stringify(b)?.slice(0, 60)];
    // The session reader's own second pass restamps the record; no stored value may differ.
    expect(differ(first, state(app)).filter((line) => !/\.(updatedAt|computed_at|last_scan_at) /.test(line))).toEqual([]);
    expect(since().filter((name) => name !== '.compose/data/vision-state.json')).toEqual([]);
  });
});

test('101 two branches that each wrote the plan are compared by their artifacts', async ({ page }) => {
  await inCase(page, async ({ page, app, shot }) => {
    const branches = feature(app).lifecycle.lifecycle_ext.branch_lineage.branches;
    expect(branches.map((branch) => branch.final_artifact.path.endsWith(PLAN))).toEqual([true, true]);
    await openItem(page, app);
    await page.getByTestId('branch-compare-toggle').click();
    await expect(page.getByTestId('branch-compare-unverified')).toBeVisible();
    await shot('3-branch-artifacts');
    await expect(page.getByText(/No artifact produced on/)).toHaveCount(0);
    await expect(page.getByText('The artifact text of either branch was not kept', { exact: false })).toBeVisible();
    await page.getByText('The artifact text of either branch', { exact: false }).scrollIntoViewIfNeeded();
    await shot('3b-text-not-kept');
  });
});

test('101 each branch shows the file name of its artifact, the whole path reachable by mouse and keyboard', async ({ page }) => {
  await inCase(page, async ({ page, app, shot }) => {
    const paths = feature(app).lifecycle.lifecycle_ext.branch_lineage.branches.map((branch) => branch.final_artifact.path);
    await openItem(page, app);
    await page.getByTestId('branch-compare-toggle').click();
    const panel = page.getByTestId('branch-compare-unverified').locator('..');
    const names = panel.getByText('plan.md', { exact: true });
    await expect(names).toHaveCount(2);
    for (const name of await names.all()) {
      await expect(name).toBeInViewport({ ratio: 1 });
      // Nothing of the name is cut off by its own box or by any box around it.
      expect(await name.evaluate((node) => {
        const own = node.getBoundingClientRect();
        for (let box = node; box; box = box.parentElement) {
          const style = getComputedStyle(box), rect = box.getBoundingClientRect();
          if (style.overflowX !== 'visible' && (own.left < rect.left - 0.5 || own.right > rect.right + 0.5 || box.scrollWidth > box.clientWidth)) return false;
        }
        return true;
      })).toBe(true);
    }
    await shot('6-file-names');
    // Mouse: resting on the name gives the whole path.
    for (const [index, name] of (await names.all()).entries()) await expect(name).toHaveAttribute('title', paths[index]);
    // Keyboard: Tab reaches each name, Enter writes the whole path out, unclipped.
    await panel.getByRole('button', { name: 'Collapse' }).focus();
    for (let index = 0; index < 2; index += 1) {
      for (let tabs = 0; tabs < 4; tabs += 1) {
        await page.keyboard.press('Tab');
        if (await names.nth(index).evaluate((node) => node === document.activeElement)) break;
      }
      await expect(names.nth(index)).toBeFocused();
      await page.keyboard.press('Enter');
    }
    const whole = panel.getByText(paths[0], { exact: true });
    await expect(whole).toHaveCount(2);
    for (const line of await whole.all()) {
      await expect(line).toBeVisible();
      expect(await line.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    }
    await shot('6b-whole-paths');
  });
});

// The session reader stores no artifact text, so this record is sent by the test to the reader's own address.
test('101 a branch record that does carry artifact text is shown as a difference', async ({ page }) => {
  await inCase(page, async ({ page, app, shot, id }) => {
    const lineage = feature(app).lifecycle.lifecycle_ext.branch_lineage;
    const texts = ['Store by account region.', 'Store by request region.'];
    lineage.branches.forEach((branch, index) => { branch.final_artifact.snapshot = '# plan\n' + texts[index] + '\n'; });
    expect((await call(page, 'POST', '/api/vision/items/' + id + '/lifecycle/branch-lineage', lineage)).status).toBe(200);
    await openItem(page, app);
    await page.getByTestId('branch-compare-toggle').click();
    await page.getByRole('button', { name: 'Show changes (+1 -1)' }).click();
    await expect(page.getByText('Store by account region.').first()).toBeVisible();
    await expect(page.getByText('Store by request region.').first()).toBeVisible();
    await expect(page.getByText(/No artifact produced on/)).toHaveCount(0);
    await shot('4-posted-snapshots-diff');
  });
});

test('101 the plan approval is answered and its change is read afterwards', async ({ page }) => {
  await inCase(page, async ({ page, app, shot, gateId, writes, since }) => {
    await openItem(page, app);
    await expect(page.getByText('+ 3. Refuse an unknown region.').first()).toBeVisible();
    await page.getByRole('button', { name: 'Approve', exact: true }).first().click();
    await expect.poll(() => state(app).gates.find((gate) => gate.id === gateId).status).toBe('resolved');
    expect(state(app).gates.find((gate) => gate.id === gateId)).toMatchObject({ outcome: 'approve', resolvedBy: 'human' });
    await page.reload();
    await openItem(page, app);
    await page.getByRole('button', { name: 'What changed' }).first().click();
    await expect(page.getByText('What changed in plan.md')).toBeVisible();
    await expect(page.getByText('as it was answered')).toBeVisible();
    await expect(page.getByText('1 line added')).toBeVisible();
    await page.getByRole('button', { name: 'Hide what changed' }).scrollIntoViewIfNeeded();
    await page.getByText('1 line added').scrollIntoViewIfNeeded();
    await shot('5-answered-change');
    expect(writes).toEqual([expect.stringMatching(/^POST \/api\/vision\/gates\/.+\/resolve$/)]);
    expect(since()).toContain('.compose/data/vision-state.json');
    expect(since()).not.toContain(PLAN);
  });
});
