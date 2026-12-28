import { test, expect } from '@playwright/test';
import { realpathSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { makeSandbox, startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';
import { journal } from '../lib/roadmap-journal.js';

test('review, cancel, approve and undo a cross-page selection on an isolated roadmap', async ({ page }, testInfo) => {
  const sb = makeSandbox('bulk');
  const root = realpathSync(sb.ws);
  const taken = new Set();
  const token = randomUUID();
  const saved = { ...process.env };
  const file = (n) => join(root, 'docs/features', 'TODO-' + n, 'feature.json');
  const read = (n) => readFileSync(file(n), 'utf8');
  let server, ui;
  try {
    writeFileSync(
      join(root, '.compose/roadmap-portfolio.json'),
      JSON.stringify({ version: 1, products: [{ id: 'app', root: '.' }] }),
    );
    for (let i = 10; i <= 35; i++) {
      mkdirSync(join(root, 'docs/features', 'TODO-' + i), { recursive: true });
      writeFileSync(
        file(i),
        JSON.stringify({
          code: 'TODO-' + i,
          description: 'Backlog item ' + i,
          level: 'feature',
          status: 'PLANNED',
          links: [],
          priority: 'P2',
        }),
      );
    }
    const original = Array.from({ length: 26 }, (_, i) => read(i + 10));
    process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({
      root,
      workspace: 'ws',
      actor: 'test-reviewer',
      projects: { app: { records: 'docs/features' } },
    });
    process.env.COMPOSE_API_TOKEN = token;
    process.env.VITE_COMPOSE_API_TOKEN = token;
    server = await startServer(sb, taken);
    ui = await startCockpit(sb, server, taken);
    await page.goto(ui.base + '/?view=roadmap-map&rm=ws&rm_tab=grooming&rm_items=1');
    page.setDefaultTimeout(12000);
    const region = page.getByRole('region', { name: 'Backlog grooming' });
    const button = (name) => region.getByRole('button', { name, exact: true });
    await button('Select page').click({ timeout: 30000 });
    await expect(region.getByText('25 of 100 selected · app')).toBeVisible();
    await region.getByLabel('Search backlog').fill('item 11');
    await expect(button('Bulk edit')).toBeDisabled();
    await region.getByLabel('Search backlog').clear();
    await region.getByRole('checkbox').first().check();
    await button('Next').click();
    await button('Select page').click();
    await button('Bulk edit').click();
    const dialog = page.getByRole('dialog');
    const preview = async () => {
      await dialog.getByLabel('Priority').selectOption('P1');
      await dialog.getByLabel('Reason for change').fill('Release blockers');
      await button('Preview changes').click();
      await expect(dialog.getByRole('listitem')).toHaveCount(2);
      await expect(dialog.getByText('P1', { exact: true })).toHaveCount(2);
    };
    await preview();
    await page.screenshot({ path: testInfo.outputPath('approval.png') });
    await button('Cancel').click();
    expect(journal(root).events).toHaveLength(0);
    await button('Bulk edit').click();
    await preview();
    expect(original.map((_, i) => read(i + 10))).toEqual(original);
    await button('Approve changes').click();
    await expect(dialog.getByText(/2 items updated/)).toBeVisible();
    expect(journal(root).events).toHaveLength(1);
    expect(original.filter((_, i) => JSON.parse(read(i + 10)).priority === 'P1')).toHaveLength(2);
    await button('Return to grooming').click();
    await page.reload();
    await page.setViewportSize({ width: 390, height: 844 });
    await button('Undo bulk edit #1').click();
    await button('Preview undo').click();
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    await page.screenshot({ path: testInfo.outputPath('undo.png') });
    expect(journal(root).events).toHaveLength(1);
    await button('Approve undo').click();
    await expect(dialog.getByText(/2 items restored/)).toBeVisible();
    expect(original.map((_, i) => read(i + 10))).toEqual(original);
    expect(journal(root).events).toHaveLength(2);
    await button('Return to grooming').click();
    await button('Groups').click();
    await region.getByRole('checkbox', { name: /Select entire group/ }).check();
    await button('Plan selection').click();
    await expect(page.getByText('26 open', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back to grooming' }).click();
    await button('Promote groups').click();
    await dialog.getByLabel('Reason for change').fill('Quarterly delivery');
    await button('Preview changes').click();
    await expect(dialog.getByRole('listitem')).toHaveCount(26);
    await button('Cancel').click();
    await button('Items').click();
    await region.getByRole('checkbox').nth(0).check();
    await region.getByRole('checkbox').nth(1).check();
    await button('Merge duplicates').click();
    await dialog.getByLabel('Keep this record').selectOption({ index: 1 });
    await dialog.getByLabel('Reason for change').fill('Consolidate the same outcome');
    await button('Preview changes').click();
    await expect(dialog.getByText('Merged into')).toBeVisible();
    await button('Approve changes').click();
    await expect(dialog.getByText(/2 items updated/)).toBeVisible();
    await button('Return to grooming').click();
    await button('Undo bulk edit #3').click();
    await button('Preview undo').click();
    await button('Approve undo').click();
    await expect(dialog.getByText(/2 items restored/)).toBeVisible();
    expect(original.map((_, i) => read(i + 10))).toEqual(original);
  } finally {
    for (const key of ['COMPOSE_ROADMAP_POLICY', 'COMPOSE_API_TOKEN', 'VITE_COMPOSE_API_TOKEN']) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    stopAll(ui?.child, server?.child);
    sb.remove();
  }
});
