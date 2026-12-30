// R02 → R03. Use the project server, the actual idea provider, and real feature files.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, stopAll } from '../scripts/flows/flow-env.mjs';
import { observationProject } from '../test/helpers/observation-project.js';
import { ideaboxContext } from '../lib/fluid/ideabox-ops.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { editableFlow } from './editable-flow.mjs';

const ask = 'Why do planners have to retype the export?';
const title = 'Include the order date';
const option = 'Show a separate date column';
const btn = (root, name) => root.getByRole('button', { name, exact: true });
const form = (root, name) => root.getByRole('form', { name, exact: true });
const write = async (page, name, label, value) => {
  const editor = form(page, name);
  await editor.getByRole('textbox', { name: label, exact: true }).fill(value);
  await editor.locator('button[type="submit"]').click();
  await expect(editor).toHaveCount(0);
};

async function question(page) {
  await btn(page, 'Questions').click();
  await btn(page, 'New question').click();
  await write(page, 'New question', 'What do you want to find out?', ask);
  await expect(page.getByRole('heading', { name: ask })).toBeVisible();
  await expect(page.getByText(/No idea is linked yet/)).toBeVisible();
  await btn(page, '＋ Add evidence').click();
  const evidence = form(page, 'New evidence');
  await evidence.getByLabel('Where it comes from').selectOption('note');
  await evidence.getByLabel('What it shows').fill('The date is missing.');
  await write(page, 'New evidence', 'What it does not show', 'One warehouse only');
  await btn(page, 'Write: Working finding').click();
  await write(page, 'Working finding', 'What it looks like so far', 'The heading needs the date.');
  await btn(page, '＋ Add an open point').click();
  await write(page, 'Still open', 'What is not known yet', 'What about other regions?');
  for (const name of [title, option]) {
    await btn(page, '＋ Capture idea').click();
    await write(page, 'New idea', 'Idea title', name);
    await expect(btn(page, name)).toBeVisible();
  }
  await expect(page.locator('[data-idea]')).toHaveCount(2);
  await page.reload();
  await expect(btn(page, 'Compare these ideas')).toBeVisible();
}

async function draft(page) {
  const idea = page.locator('[data-idea]').filter({ has: btn(page, title) });
  const id = await idea.getAttribute('data-idea');
  await btn(idea, 'Preview for planning').click();
  const preview = form(page, 'Preview for planning');
  await expect(preview.getByLabel('What is still uncertain')).toHaveValue('What about other regions?');
  await expect(preview.getByRole('textbox', { name: 'Option 1', exact: true })).toHaveValue(option);
  await expect(preview.getByLabel('What it does not show')).toHaveValue('One warehouse only');
  await write(page, 'Preview for planning', 'How to check that it worked', 'Count manual edits');
  await page.getByRole('link', { name: 'Planning draft: ' + title }).click();
  await btn(page, 'Edit the draft').click();
  await write(page, 'Edit the draft', 'Why this', 'No planner should have to retype a date.');
  await page.reload();
  const saved = page.getByRole('article', { name: 'Research draft' });
  for (const text of [option, 'Count manual edits', 'No planner should have to retype a date.', 'What about other regions?', 'One warehouse only']) {
    await expect(saved).toContainText(text);
  }
  return id;
}

async function choose(page) {
  const placement = form(page, 'Place in plan');
  await placement.getByLabel('Required for').selectOption('RD-5');
  await placement.getByRole('checkbox', { name: /RD-4/ }).check();
  return placement;
}

for (const width of [1280, 390, 320]) {
  test('question to one confirmed work item with a cancellable placement at ' + width, async ({ page }, info) => {
    const sb = makeSandbox('test-research');
    let project, server, dev;
    try {
      project = observationProject('test-research', { version: 2, capabilities: { stratum: false, lifecycle: false, guard: false } });
      sb.ws = project.root;
      const errors = [], placements = [];
      page.setDefaultTimeout(12000);
      page.on('pageerror', e => errors.push(e.message));
      page.on('request', req => {
        if (req.method() === 'POST' && req.url().endsWith('/api/research/drafts') && req.postDataJSON()?.action === 'place')
          placements.push(req.postDataJSON());
      });
      await page.setViewportSize({ width, height: 844 });
      if (process.env.COMPOSE_PACKAGED_UI === '1') server = await startServer(sb, new Set());
      else dev = await editableFlow(sb);
      const base = (dev || server).base;
      const plan = () => capture(sb.ws).data.features;
      const file = () => readFileSync(join(sb.ws, 'ROADMAP.md'), 'utf8');
      const before = { features: plan(), file: file() };
      await page.goto(base + '/?view=ideabox');
      await question(page);
      const id = await draft(page);
      const placement = await choose(page);
      await expect(placement.getByRole('list', { name: 'Placement preview' }).getByRole('listitem'))
        .toHaveText([/Needed first.*RD-4/, /New work item.*Include the order date/, /Needed by.*RD-5/]);
      await placement.scrollIntoViewIfNeeded();
      await expect.poll(() => placement.evaluate(el => el.scrollWidth <= el.clientWidth &&
        el.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath('draft-' + width + '.png') });
      await btn(placement, 'Cancel placement').click();
      await expect(btn(page, 'Resume placement')).toBeFocused();
      expect(placements).toHaveLength(0);
      expect({ features: plan(), file: file() }).toEqual(before);
      await expect(page.getByRole('heading', { name: 'Placement choices cleared' })).toBeVisible();
      await page.keyboard.press('Enter');
      await expect(placement.getByLabel('Required for')).toBeFocused();
      await expect(placement.getByLabel('Required for')).toHaveValue('');
      await expect(placement.getByRole('checkbox', { name: /RD-4/ })).not.toBeChecked();
      await choose(page);
      await btn(placement, 'Add to plan').click();
      await expect(btn(page, 'Open the work item')).toBeVisible();
      await page.reload();
      await btn(page, 'Open the work item').click();
      const origin = page.locator('[data-feature-origin]');
      await expect(origin).toContainText('No planner should have to retype a date.');
      await page.reload();
      await origin.getByRole('link', { name: ask }).click();
      await expect(btn(page, 'Compare these ideas')).toBeVisible();
      await expect(page.locator('[data-idea]').filter({ has: btn(page, title) })).toContainText('In plan');
      expect(placements).toHaveLength(1);
      const rows = plan();
      const made = rows.filter(row => row.promotedFrom === id);
      expect(made).toHaveLength(1);
      expect(made[0].depends_on).toEqual(['RD-4']);
      expect(rows.find(row => row.id === 'RD-5').depends_on).toEqual([made[0].id]);
      const { provider } = await ideaboxContext(sb.ws);
      const item = await provider.getRecord(id);
      expect(item.links.filter(link => link.type === 'promoted_to').map(link => link.target)).toEqual([made[0].id]);
      expect(errors).toEqual([]);
    } finally {
      dev?.stop();
      stopAll(server?.child);
      project?.remove();
      sb.remove();
    }
  });
}
