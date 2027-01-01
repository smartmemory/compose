// Flow 011, read the key and the data boundaries: Overview, "Reading this view", what it covers, close.
// The panel must name what was read and what was not, give the keyboard back, and change nothing.
import { test, expect } from '@playwright/test';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';
import { saved, shot, watchWrites } from './v21-proof.mjs';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
test.setTimeout(90000);

async function overview(page, prepare, body) {
  const sb = makeSandbox('test-v21-proof-011');
  let app, undo;
  try {
    writeFileSync(join(sb.ws, 'ROADMAP.md'), '# Roadmap\n\n| # | Item | Status |\n|---|---|---|\n| 1 | TEST-1: export totals | PLANNED |\n');
    undo = prepare?.(sb.ws);
    app = await editableFlow(sb);
    page.setDefaultTimeout(15000);
    const writes = watchWrites(page);
    const open = page.getByRole('button', { name: 'Reading this view' });
    const dialog = page.getByRole('dialog'), coverage = dialog.getByTestId('overview-coverage');
    const load = async () => { await page.goto(app.base + '/?view=first'); await expect(open).toBeVisible({ timeout: 30000 }); };
    await load();
    await body({ ws: sb.ws, open, dialog, coverage, load });
    expect(writes).toEqual([]);
  } finally { await app?.stop(); undo?.(); sb.remove(); }
}

test('the panel says what was read, closes by key and by button, gives the focus back and saves nothing', async ({ page }) => {
  await overview(page, null, async ({ ws, open, dialog, coverage, load }) => {
    await expect(page.getByText('Create your first feature to start tracking work')).toBeVisible();
    const before = saved(ws);
    await open.click();
    await expect(dialog.getByRole('heading', { name: 'Reading this view' })).toBeVisible();
    await expect(coverage).toContainText('What this reading covers');
    await expect(coverage).not.toContainText('Ledger history unavailable');
    await expect(coverage).toContainText('No work history is recorded here yet.');
    await shot(page, '1-open');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /close/i }).first().click();
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
    await load();
    await open.click();
    await expect(coverage).toContainText('What this reading covers');
    await shot(page, '2-after-reload');
    expect(saved(ws)).toEqual(before);
  });
});

test('a work history that cannot be read is named, and is named no longer once it can be read', async ({ page }) => {
  let records;
  await overview(page, ws => {
    records = join(ws, '.compose/data/ledger-records');
    mkdirSync(records, { recursive: true });
    chmodSync(records, 0o000);
    return () => chmodSync(records, 0o700);
  }, async ({ open, coverage, load }) => {
    await open.click();
    await expect(coverage).toContainText(/Missing ·.*ledger/);
    await expect(coverage).toContainText('Ledger history unavailable');
    await shot(page, '3-unread');
    await load();
    await open.click();
    await expect(coverage).toContainText('Ledger history unavailable');
    chmodSync(records, 0o700);
    await expect(async () => {
      await load();
      await open.click();
      await expect(coverage).toContainText('What this reading covers');
      await expect(coverage).not.toContainText('Ledger history unavailable', { timeout: 2000 });
    }).toPass({ timeout: 40000 });
    await shot(page, '4-read-again');
  });
});
