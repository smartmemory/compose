// Workflow 046 in the built page: inspect an item, change it, connect, follow the link, delete, and read the records back.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { withApp } from '../test/helpers/v21-plan-paths-app.js';
import { prepareItemProject } from '../test/helpers/v21-plan-paths-items.js';

const NOTE = 'Check the region list with legal';
const FEATURE = 'Send a receipt after payment';
const read = (root, name) => readFileSync(join(root, name), 'utf8');
const store = (root) => JSON.parse(read(root, '.compose/data/vision-state.json'));
const itemByTitle = (root, title) => store(root).items.find((i) => i.title === title);
const featureItem = (root) => store(root).items.find((i) => i.lifecycle?.featureCode === 'BILL-RECEIPT-1');
const links = (root) => store(root).connections.map((c) => [c.type, c.fromId, c.toId]);

async function openItem(page, title) {
  await page.getByText(title, { exact: true }).first().click();
  await expect(page.getByTestId('item-detail-title')).toContainText(title);
}
const statusBox = (page) => page.locator('select').filter({ hasText: 'Superseded' });

test('046 item detail: refusal, roadmap follow-through, edit, connect, follow, delete', async ({ page }) => {
  await withApp(page, '046', async ({ app, shot, writes }) => {
    const roadmapBefore = read(app.root, 'docs/ROADMAP.md');
    const recordBefore = read(app.root, 'docs/features/BILL-RECEIPT-1/feature.json');
    await page.goto(app.base + '/?view=tree');
    await openItem(page, FEATURE);
    await shot('1-feature');

    // A hand-written roadmap owns the status: the change is refused with the reason, and nothing is written.
    await statusBox(page).selectOption({ label: 'In progress' });
    await expect(page.getByText('This project keeps the status in its roadmap text.', { exact: false })).toBeVisible();
    await expect(statusBox(page)).toHaveValue('planned');
    await shot('2-status-refused');
    expect(read(app.root, 'docs/ROADMAP.md')).toBe(roadmapBefore);
    expect(read(app.root, 'docs/features/BILL-RECEIPT-1/feature.json')).toBe(recordBefore);
    expect(featureItem(app.root).status).toBe('planned');

    // The hand-made note is the tracker's own: its status and description are changed here and read back from disk.
    await openItem(page, NOTE);
    await statusBox(page).selectOption({ label: 'In progress' });
    await expect.poll(() => itemByTitle(app.root, NOTE).status).toBe('in_progress');
    await page.getByText('Click to add description...').click();
    await page.getByRole('textbox', { name: 'Description' }).fill('Legal confirms the region list before the store is built.');
    await page.getByTestId('item-detail-title').click();
    await expect.poll(() => itemByTitle(app.root, NOTE).description).toBe('Legal confirms the region list before the store is built.');
    await shot('3-note-changed');
    // Nobody gave the note a group and its title holds no feature code, so it has none. Soft: the later steps still run.
    expect.soft(itemByTitle(app.root, NOTE).group ?? '').toBe('');

    // Connect the feature to the note, follow the link there and back.
    await openItem(page, FEATURE);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByText(NOTE, { exact: true }).last().click();
    const ids = { feature: featureItem(app.root).id, note: itemByTitle(app.root, NOTE).id };
    await expect.poll(() => links(app.root)).toEqual([['informs', ids.feature, ids.note]]);
    await expect(page.getByText('informs to', { exact: false })).toBeVisible();
    await shot('4-connected');
    await page.getByText(NOTE, { exact: true }).last().click();
    await expect(page.getByTestId('item-detail-title')).toContainText(NOTE);
    await expect(page.getByText('informs from', { exact: false })).toBeVisible();
    await shot('5-followed');

    // Delete the note: asked first, Cancel keeps it, Confirm removes it and its link and nothing else.
    const others = store(app.root).items.filter((i) => i.id !== ids.note).map((i) => i.id).sort();
    const remove = page.getByTitle('Delete this item from the tracker');
    await remove.click();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(itemByTitle(app.root, NOTE)).toBeTruthy();
    await remove.click();
    await shot('6-confirm');
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect.poll(() => itemByTitle(app.root, NOTE)).toBeUndefined();
    expect(links(app.root)).toEqual([]);
    expect(store(app.root).items.map((i) => i.id).sort()).toEqual(others);
    await expect(page.getByText(NOTE, { exact: true })).toHaveCount(0);
    await shot('7-deleted');
    expect(writes.map((w) => w.replace(/[0-9a-f-]{36}|note-legal/g, ':id'))).toEqual([
      'PATCH /api/vision/items/:id', 'PATCH /api/vision/items/:id', 'PATCH /api/vision/items/:id',
      'POST /api/vision/connections', 'DELETE /api/vision/items/:id',
    ]);

    // The refusal says "Change it there, and the item follows": change it there, with the item open.
    await openItem(page, FEATURE);
    writeFileSync(join(app.root, 'docs/ROADMAP.md'),
      roadmapBefore.replace(/(### BILL-RECEIPT-1[^\n]*\n\*\*Status:\*\* )PLANNED/, '$1IN_PROGRESS'));
    // The open page follows it by itself, and a reload keeps it.
    await expect.soft(statusBox(page)).toHaveValue('in_progress', { timeout: 15000 });
    await page.reload();
    await openItem(page, FEATURE);
    await expect.soft(statusBox(page)).toHaveValue('in_progress', { timeout: 15000 });
    await shot('8-after-roadmap-edit');
  }, { prepare: prepareItemProject });
});
