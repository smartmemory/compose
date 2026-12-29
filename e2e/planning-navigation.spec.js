// Project navigation must preserve a proposal opened directly from Research,
// even when its address has no selected work item to identify the project.
import { randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';
import { waveProject } from '../test/helpers/wave-project.js';
import { composedRoadmaps } from '../lib/roadmap-reader/composition.js';
import { saveProposal } from '../lib/planning-proposals.js';

async function saveComparison(root, other) {
  const project = waveProject({ enrolled: true });
  try {
    for (const target of [root, other]) {
      mkdirSync(join(target, '.compose'), { recursive: true });
      const config = JSON.parse(readFileSync(join(root, '.compose/compose.json')));
      const workspaceId = target === root ? 'test-waves' : 'test-other';
      writeFileSync(join(target, '.compose/compose.json'), JSON.stringify({ ...config, workspaceId }));
      for (const name of ['.compose/roadmap-portfolio.json', 'docs', 'ROADMAP.md'])
        cpSync(join(project.root, name), join(target, name), { recursive: true });
    }
  } finally { project.close(); }
  const workspace = 'test-waves';
  const family = () => composedRoadmaps([{ id: workspace, root }]);
  const work = work => ({ workspace, project: 'app', work });
  const target = work('EXPORT-1'), producer = work('SHIP-1');
  const source = family().revision;
  const content = { name: 'Friday export', brief: 'Check the total', target, workers: 4, machine: 2,
    items: [{ id: target, title: 'Review reports', needs: [], remainingMinutes: 15 }],
    outputs: [{ name: 'Reports CSV', producer, consumer: target, check: 'Check every row' }] };
  const { id, revision } = await saveProposal(root, { source, request: randomUUID(), content }, 'Author', family);
  const next = await saveProposal(root, { id, of: revision, source, request: randomUUID(),
    content: { ...content, machine: 1 } }, 'Author', family);
  return { view: 'roadmap-map', rm: workspace, rm_tab: 'drafts', rm_proposal: id,
    rm_proposalRevision: next.revision, rm_against: revision, rm_forecast: 'waves' };
}

test('a forecast without a selected item returns to both saved revisions in its original project', async ({ page }) => {
  const sandbox = makeSandbox('test_compose_forecast');
  const root = realpathSync(sandbox.ws), other = join(root, '..', 'test_compose_other');
  let ui;
  try {
    const params = await saveComparison(root, other);
    const records = () => readFileSync(join(root, '.compose/data/records.json'), 'utf8');
    const before = records(), reads = [];
    ui = await editableFlow(sandbox);
    page.on('request', request => {
      if (request.url().includes('/api/research/proposals')) reads.push([request.method(), request.headers()['x-compose-workspace-id']]);
    });
    await page.goto(ui.base + '/?' + new URLSearchParams(params));
    const forecast = page.getByLabel('Saved proposal forecast');
    await expect(forecast).toContainText('20 min longer', { timeout: 30000 });
    const switcher = page.locator('[data-testid=project-btn]:visible').first();
    await page.locator('.ov > aside:visible').getByRole('button', { name: 'Fleet', exact: true }).click();
    await switcher.click();
    const input = page.getByTestId('project-input');
    await input.fill(other);
    await input.press('Enter');
    await expect(switcher).toHaveAttribute('title', other, { timeout: 20000 });
    const count = reads.length;
    await page.goBack();
    const warning = page.getByRole('alert').filter({ hasText: 'another project' });
    await expect(warning).toContainText(params.rm_proposal);
    expect(reads).toHaveLength(count);
    await warning.getByRole('button', { name: 'Stay in this project' }).click();
    await expect(page.locator('.net-scroll')).toBeVisible();
    expect([...new URL(page.url()).searchParams.keys()].filter(k => k.startsWith('rm'))).toEqual([]);
    await page.goBack();
    await warning.getByRole('button', { name: 'Open original project' }).click();
    await expect(switcher).toHaveAttribute('title', root, { timeout: 20000 });
    await expect(forecast).toContainText('20 min longer');
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject(params);
    await page.reload();
    await expect(forecast).toContainText('20 min longer', { timeout: 20000 });
    expect(reads.length).toBeGreaterThan(count);
    expect(reads.every(([method, id]) => method === 'GET' && id === params.rm)).toBe(true);
    expect(records()).toEqual(before);
  } finally {
    ui?.stop();
    sandbox.remove();
  }
});

test('two editors compare concurrent changes and save a deliberate successor without losing a draft', async ({ page, context }) => {
  const sandbox = makeSandbox('test_compose_proposal_tabs');
  const root = realpathSync(sandbox.ws);
  const second = await context.newPage();
  let ui;
  try {
    const params = await saveComparison(root, join(root, '..', 'test_compose_other'));
    delete params.rm_forecast;
    ui = await editableFlow(sandbox);
    const url = ui.base + '/?' + new URLSearchParams(params);
    const button = (tab, name) => tab.getByRole('button', { name, exact: true });
    const brief = second.getByRole('textbox', { name: 'Brief', exact: true });
    for (const tab of [page, second]) {
      await tab.goto(url);
      await button(tab, 'Edit proposal').click({ timeout: 30000 });
    }
    await page.getByLabel('Proposal name').fill('Friday export with checks');
    await page.getByRole('textbox', { name: 'Brief', exact: true }).fill('Totals by owner');
    await brief.fill('Totals by day');
    await button(page, 'Save revision').click();
    await expect(page.getByRole('combobox', { name: 'Saved revision', exact: true }).locator('option')).toHaveCount(3);
    await button(second, 'Save revision').click();
    await expect(button(second, 'Compare with latest')).toBeVisible();
    await button(second, 'Compare with latest').click();
    await expect(brief).toHaveValue('Totals by day');
    await expect(second.getByLabel('Concurrent changes')).toContainText('Totals by owner');
    await expect(second.getByLabel('Proposal name')).toHaveValue('Friday export with checks');
    await expect(button(second, 'Save revision')).toBeDisabled();
    await second.reload();
    await expect(brief).toHaveValue('Totals by day', { timeout: 20000 });
    await button(second, 'All proposals').click();
    await second.goBack();
    await expect(brief).toHaveValue('Totals by day');
    await button(second, 'Compare with latest').click();
    await second.getByLabel('I reviewed the latest revision').check();
    await button(second, 'Save revision').click();
    const versions = second.getByRole('combobox', { name: 'Saved revision', exact: true });
    await expect(versions.locator('option')).toHaveCount(4);
    await expect(second.getByRole('heading', { name: 'Friday export with checks' })).toBeVisible();
    await expect(second.getByLabel('Revision comparison')).toContainText('Totals by day');
    await expect(second.getByLabel('Revision comparison')).toContainText('Totals by owner');
    await second.reload();
    await expect(versions.locator('option')).toHaveCount(4);
    await button(second, 'Set aside').click();
    await expect(button(second, 'Reopen proposal')).toBeVisible();
    await button(second, 'All proposals').click();
    await second.getByText('Set aside (1)', { exact: true }).click();
    await second.getByRole('button', { name: /Friday export with checks/ }).click();
    await button(second, 'Reopen proposal').click();
    await expect(button(second, 'Edit proposal')).toBeVisible();
    await expect(versions.locator('option')).toHaveCount(6);
    // Pass the HTTP parser and reach the real semantic check. No valid confirmation.
    const features = Array.from({ length: 2000 }, (_, i) => 'TEST-' + 'A'.repeat(54) + i);
    const response = await ui.checkInvalidList(features);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Invalid build confirmation');
  } finally {
    await second.close();
    ui?.stop();
    sandbox.remove();
  }
});

test('a second competing save requires a new review and keeps fields from the newest revision', async ({ page, context }) => {
  const sandbox = makeSandbox('test_compose_proposal_repeat');
  const root = realpathSync(sandbox.ws);
  const editor = await context.newPage();
  let ui;
  try {
    const params = await saveComparison(root, join(root, '..', 'test_compose_other'));
    for (const key of ['rm_forecast', 'rm_proposalRevision', 'rm_against']) delete params[key];
    ui = await editableFlow(sandbox);
    const url = ui.base + '/?' + new URLSearchParams(params);
    const action = (tab, name) => tab.getByRole('button', { name, exact: true });
    const name = tab => tab.getByRole('textbox', { name: 'Proposal name', exact: true });
    const workers = tab => tab.getByRole('combobox', { name: 'Workers', exact: true });
    const brief = editor.getByRole('textbox', { name: 'Brief', exact: true });
    const reviewed = editor.getByLabel('I reviewed the latest revision');
    const versions = tab => tab.getByRole('combobox', { name: 'Saved revision', exact: true }).locator('option');
    for (const tab of [page, editor]) await tab.goto(url);
    await action(editor, 'Edit proposal').click({ timeout: 30000 });
    await brief.fill('Keep the Friday draft');
    for (const [revision, count] of [[3, 5], [4, 7]]) {
      await action(page, 'Edit proposal').click({ timeout: 30000 });
      await name(page).fill('Capacity for ' + count);
      await workers(page).selectOption(String(count));
      await action(page, 'Save revision').click();
      await expect(versions(page)).toHaveCount(revision);
      await action(editor, 'Save revision').click();
      await action(editor, 'Compare with latest').click();
      await expect(name(editor)).toHaveValue('Capacity for ' + count);
      await expect(workers(editor)).toHaveValue(String(count));
      await expect(brief).toHaveValue('Keep the Friday draft');
      await expect(reviewed).not.toBeChecked();
      await expect(action(editor, 'Save revision')).toBeDisabled();
      await reviewed.check();
    }
    await action(editor, 'Save revision').click();
    await expect(versions(editor)).toHaveCount(5);
    await editor.reload();
    await expect(editor.getByRole('heading', { name: 'Capacity for 7' })).toBeVisible();
    await action(editor, 'Edit proposal').click();
    await expect(workers(editor)).toHaveValue('7');
    await expect(brief).toHaveValue('Keep the Friday draft');
  } finally {
    await editor.close();
    ui?.stop();
    sandbox.remove();
  }
});
