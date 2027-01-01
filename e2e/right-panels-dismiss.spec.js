// COMP-RIGHT-PANELS-DISMISS-1: every right-hand panel of the built page, closed with a real click beside it.
//   COMPOSE_PACKAGED_UI=1 npx playwright test --workers=1 --config e2e/playwright.config.js e2e/right-panels-dismiss.spec.js
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { addIdea, ideaboxContext } from '../lib/fluid/ideabox-ops.js';
import { withApp } from '../test/helpers/v21-plan-paths-app.js';
import { preparePlanProject } from '../test/helpers/v21-plan-paths-project.js';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'runs on the built page');

const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const item = (id, title) => ({ id, type: 'feature', title, status: 'planned', description: title, confidence: 0, phase: null,
  position: { x: 0, y: 0 }, createdAt: ago(600), updatedAt: ago(600) });

async function prepare(root) {
  preparePlanProject(root);
  const put = (path, value) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), JSON.stringify(value));
  };
  put('.compose/data/vision-state.json', { gates: [], connections: [], items: [item('i-one', 'Open the store'), item('i-two', 'Count the stock')] });
  const queue = JSON.parse(readFileSync(join(root, 'ops/queues/product-units.json'), 'utf8'));
  queue.units['EXPORT-RUN-1'] = { title: 'Write the export', state: 'author', dispatched_at: ago(50) };
  queue.units['EXPORT-RUN-2'] = { title: 'Check the export', state: 'review', dispatched_at: ago(90), author_done_at: ago(20) };
  put('ops/queues/product-units.json', queue);
  put('ops/status/out/product/summary.json', { as_of: ago(5), no_data: {}, gate_minutes: { median: 7, last5: [['EXPORT-RUN-1', 7]], basis: 'Gate runs of the last week' } });
  const ideas = await ideaboxContext(root);
  for (const title of ['Warn when an export is late', 'Email the finished export']) await addIdea(ideas, { title, source: 'A sample interview' });
  return root;
}

/** Press at one place, let go at another, as a person marking text does. */
async function drag(page, from, to) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 5 });
  await page.mouse.up();
}

/** The panel is open: marking text out of it keeps it, then one click at `beside` closes it. */
async function closesBeside(page, panel, beside, shot, name) {
  await expect(panel).toBeVisible();
  await shot(name + '-open');
  const box = await panel.boundingBox();
  await drag(page, [box.x + box.width / 2, box.y + 60], beside);
  await page.waitForTimeout(150);
  await expect(panel, 'marking text keeps it').toBeVisible();
  await page.mouse.click(...beside);
  await expect(panel, 'a click beside closes it').toBeHidden();
  await shot(name + '-closed');
}

test('1280: the rooms', async ({ page }) => {
  await withApp(page, '1280', async ({ app, shot }) => {
    const visit = (query) => page.goto(app.base + '/?view=' + query);
    const beside = [400, 800];

    await visit('tree');
    const side = page.locator('[data-context-panel-open="true"]');
    await page.locator('[data-item-id="i-one"]').click();
    await expect(side.getByTestId('item-detail-title')).toHaveText('Open the store');
    await page.locator('[data-item-id="i-two"]').click();
    await expect(side.getByTestId('item-detail-title')).toHaveText('Count the stock');
    await closesBeside(page, side, beside, shot, 'item');
    await page.locator('[data-item-id="i-two"]').click(); // the row just closed opens again with one click
    await expect(side.getByTestId('item-detail-title')).toHaveText('Count the stock');
    // Closed before the Map: an open side panel follows the pick there, and the record then fills the rest of the room.
    await page.mouse.click(...beside);
    await expect(side).toBeHidden();

    await visit('roadmap-map');
    await page.getByRole('button', { name: 'Map tools', exact: true }).click();
    await page.locator('[data-block-for="1"]').click();
    await expect(page.getByTestId('block-panel')).toContainText('Regional exports');
    await page.locator('[data-block-for="2"]').click();
    await expect(page.getByTestId('block-panel')).toContainText('Billing');
    await closesBeside(page, page.getByTestId('block-panel'), beside, shot, 'map-block');
    await page.goBack();
    await expect(page.getByTestId('block-panel'), 'Back shows it again').toBeVisible();
    await page.locator('[data-map-row="block"][data-node-id="1"] button[aria-label="open"]').first().click();
    await page.locator('[data-feature-for="EXPORT-STORE-1"]').click();
    await closesBeside(page, page.getByTestId('feature-panel'), beside, shot, 'map-feature');

    await visit('dashboard&unit=EXPORT-STORE-1');
    await expect(page.getByTestId('unit-record-panel')).toContainText('waiting for the region list');
    await closesBeside(page, page.getByTestId('unit-record-panel'), [700, 105], shot, 'unit');
    await expect(page).not.toHaveURL(/unit=/);

    await visit('process');
    await page.getByRole('button', { name: /details$/ }).first().click();
    await closesBeside(page, page.getByTestId('process-drawer'), [500, 110], shot, 'process');

    await page.evaluate(() => window.dispatchEvent(new CustomEvent('compose:open-inbox', { cancelable: true })));
    await closesBeside(page, page.getByTestId('inbox-drawer'), [500, 110], shot, 'inbox');
  }, { prepare });
});

test('1280: Day, ideas with a draft, Monitor', async ({ page }) => {
  await withApp(page, '1280', async ({ app, shot }) => {
    await page.goto(app.base + '/?view=day');
    const blocks = page.getByTestId('look-block');
    await blocks.first().click();
    const unit = page.getByTestId('look-panel');
    await closesBeside(page, unit, [500, 850], shot, 'day');

    await page.goto(app.base + '/?view=ideabox');
    await page.getByText('Warn when an export is late').first().click();
    const idea = page.locator('.idea-detail');
    await page.getByText('Email the finished export').first().click();
    await expect(idea).toContainText('IDEA-2');
    const comment = idea.locator('textarea, input[type="text"], input:not([type])').last();
    await comment.fill('Half a thought');
    await page.mouse.click(400, 860);
    await page.waitForTimeout(200);
    await expect(comment).toHaveValue('Half a thought');
    await shot('idea-draft-kept');
    await comment.fill('');
    await closesBeside(page, idea, [400, 860], shot, 'idea');

    await page.goto(app.base + '/?view=first');
    await page.locator('.pm-row[data-record]').first().click();
    await closesBeside(page, page.getByRole('dialog', { name: 'Monitor evidence' }), [60, 500], shot, 'monitor-evidence');
    await page.getByRole('button', { name: 'Find a build' }).click();
    await closesBeside(page, page.getByTestId('overview-drawer'), [300, 500], shot, 'monitor-drawer');
  }, { prepare });
});

test('390: the panels that leave room beside them', async ({ page }) => {
  await withApp(page, '390', async ({ app, shot }) => {
    await page.goto(app.base + '/?view=process');
    await page.getByRole('button', { name: /details$/ }).first().click();
    await closesBeside(page, page.getByTestId('process-drawer'), [15, 500], shot, 'process');
    await page.goto(app.base + '/?view=first');
    await page.locator('.pm-row[data-record]').first().click();
    const evidence = page.getByRole('dialog', { name: 'Monitor evidence' });
    await expect(evidence).toBeVisible();
    await shot('monitor-evidence-open');
    await page.goto(app.base + '/?view=tree');
    await page.locator('[data-item-id="i-one"]').click();
    await expect(page.locator('[data-context-panel-open="true"]')).toBeVisible();
    await shot('item-open');
    await page.goto(app.base + '/?view=dashboard&unit=EXPORT-STORE-1');
    await expect(page.getByTestId('unit-record-panel')).toBeVisible();
    await shot('unit-open');
  }, { prepare, width: 390, height: 844 });
});
