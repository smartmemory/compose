// Flow 038, see how ideas become work: Research & ideas, Analytics, counts by status, source and group, and roadmap links.
// Each count is compared with the saved ideas, again after a reload and after one idea has moved on.
import { test, expect } from '@playwright/test';
import { chmodSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';
import { saved, shot, watchWrites } from './v21-proof.mjs';
import { addDiscussion, addIdea, ideaboxContext, killIdea, promoteIdea, setAsideIdea } from '../lib/fluid/ideabox-ops.js';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
test.setTimeout(90000);

// Source: interview 4, support 3, none 1. Group: Export 4, Access 2, none 2. New 3, Discussing 1, Promoted 1, Deferred 1, Killed 2.
async function eightIdeas(root) {
  const ctx = await ideaboxContext(root);
  for (const [title, source, cluster] of [
    ['Late export warning', 'TEST interview', 'Export'], ['Email the export', 'TEST interview', 'Export'],
    ['Spreadsheet export', 'TEST interview', 'Export'], ['Scheduled export', 'TEST interview', 'Export'],
    ['Passkey sign-in', 'TEST support', 'Access'], ['Magic link sign-in', 'TEST support', 'Access'],
    ['Dark mode', 'TEST support', null], ['Print view', '', null],
  ]) await addIdea(ctx, { title, source, cluster });
  await addDiscussion(ctx, 'IDEA-2', { text: 'TEST worth a look' });
  await promoteIdea(ctx, 'IDEA-3', 'EXPORT-1');
  await setAsideIdea(ctx, 'IDEA-4', 'TEST after the release');
  await killIdea(ctx, 'IDEA-6', 'TEST passkey covers it');
  await killIdea(ctx, 'IDEA-8', 'TEST not needed');
  return ctx;
}

test('the counts match the saved ideas, before and after a reload and after one idea is turned down', async ({ page }) => {
  const sb = makeSandbox('test-v21-proof-038');
  let app;
  try {
    const ctx = await eightIdeas(sb.ws);
    const writes = watchWrites(page);
    app = await editableFlow(sb);
    page.setDefaultTimeout(15000);
    const panel = page.getByRole('region', { name: 'Idea analytics' });
    const part = async name => (await panel.getByRole('region', { name }).innerText()).replace(/\s+/g, ' ');
    const open = async () => {
      await page.goto(app.base + '/?view=first');
      await page.getByRole('navigation', { name: 'Lifecycle' }).getByRole('button', { name: 'Research & ideas' }).click();
      await page.getByRole('button', { name: 'Analytics' }).click();
      await expect(panel).toContainText('Workspace · 8 saved ideas', { timeout: 30000 });
    };
    const counts = async want => {
      const status = await part('Current status');
      for (const [name, n] of Object.entries(want)) expect(status).toMatch(new RegExp(`${name} ${n}\\b`));
    };
    await open();
    const before = saved(sb.ws);
    await counts({ New: 3, Discussing: 1, Promoted: 1, Deferred: 1, Other: 0, Killed: 2 });
    expect(await part('Current status')).toContain('Promoted · 1 of 8 (12.5%)');
    expect(await part('Sources')).toMatch(/TEST interview 4 TEST support 3 No source 1/);
    expect(await part('Groups')).toMatch(/Export 1\/4 · 25% Access 0\/2 · 0% Ungrouped 0\/2/);
    await shot(page, '1-analytics');
    const filter = page.getByRole('combobox').filter({ hasText: 'All statuses' });
    const options = await filter.locator('option').evaluateAll(all => all.map(o => [o.value, o.textContent]));
    const shown = {};
    for (const [value, label] of options.slice(1)) {
      await filter.selectOption(value);
      await page.waitForTimeout(300);
      shown[label] = await page.getByText(/^IDEA-\d+$/).allInnerTexts();
    }
    expect(shown).toEqual({ New: ['IDEA-1', 'IDEA-5', 'IDEA-7'], Discussing: ['IDEA-2'], Promoted: ['IDEA-3'], Deferred: ['IDEA-4'], Other: [] });
    await filter.selectOption(options[0][0]);
    await panel.getByRole('button', { name: 'Check roadmap links' }).click();
    await expect(panel).toContainText('EXPORT-1 · PLANNED · Linked both ways');
    await shot(page, '2-links');
    await open();
    await counts({ New: 3, Killed: 2 });
    expect(saved(sb.ws)).toEqual(before);
    expect(writes).toEqual([]);
    await killIdea(ctx, 'IDEA-1', 'TEST turned down meanwhile');
    await open();
    await counts({ New: 2, Discussing: 1, Promoted: 1, Deferred: 1, Killed: 3 });
    expect(await part('Current status')).toContain('Killed · 3 of 8 (37.5%)');
    await shot(page, '3-one-turned-down');
  } finally { await app?.stop(); sb.remove(); }
});

/** Research & ideas while the saved ideas cannot be read. `allow` gives the folder back. */
async function unreadable(page, body) {
  const sb = makeSandbox('test-v21-proof-038');
  const data = join(sb.ws, 'docs/product/fluid/records');
  let app;
  try {
    await eightIdeas(sb.ws);
    expect(readdirSync(data).filter(name => name.startsWith('IDEA-'))).toHaveLength(8);
    app = await editableFlow(sb);
    page.setDefaultTimeout(15000);
    chmodSync(data, 0o000);
    await page.goto(app.base + '/?view=first');
    await page.getByRole('navigation', { name: 'Lifecycle' }).getByRole('button', { name: 'Research & ideas' }).click();
    await expect(page.getByText('Could not load the ideas.')).toBeVisible();
    await body(() => chmodSync(data, 0o700));
  } finally { chmodSync(data, 0o700); await app?.stop(); sb.remove(); }
}

test('ideas that cannot be read are said to be missing, and come back with Try again', async ({ page }) => {
  await unreadable(page, async allow => {
    allow();
    await page.getByRole('button', { name: 'Try again' }).first().click();
    await page.getByRole('button', { name: 'Analytics' }).click();
    await expect(page.getByRole('region', { name: 'Idea analytics' })).toContainText('Workspace · 8 saved ideas');
    await expect(page.getByText('Could not load the ideas.')).toHaveCount(0);
    await shot(page, '4-back');
  });
});

test('ideas that cannot be read are not counted as none', async ({ page }) => {
  await unreadable(page, async () => {
    await page.getByRole('button', { name: 'Analytics' }).click();
    await shot(page, '5-counted-as-none');
    await expect(page.locator('body')).not.toContainText(/No saved ideas yet|0 saved ideas|0 untriaged|0 on board/, { timeout: 3000 });
  });
});
