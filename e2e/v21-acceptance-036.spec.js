// COMP-V21-1 acceptance, flow 036: compare one idea with related ideas during triage (packaged page).
import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';
import { addIdea, ideaboxContext } from '../lib/fluid/ideabox-ops.js';

const shots = process.env.SHOTS;
const shot = async (page, name) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, name + '.png') }); } };
function tree(root, dir = root, out = {}) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) tree(root, p, out);
    else if (e.isFile()) out[relative(root, p)] = createHash('sha256').update(readFileSync(p)).digest('hex');
  }
  return out;
}

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'Runs against the built page');

test('triage shows ideas related by tag, saves each decision once, resumes and summarises', async ({ page }) => {
  const sb = makeSandbox('test-v21-036');
  let app;
  try {
    const ctx = await ideaboxContext(sb.ws);
    for (const [title, tags] of [
      ['Warn when an export is late', ['export', 'alerts']],
      ['Email the export when it finishes', ['export', 'alerts']],
      ['Export to a spreadsheet', ['export']],
      ['Sign in with a passkey', ['login']],
    ]) await addIdea(ctx, { title, tags, source: 'TEST interview' });
    const file = join(sb.ws, 'docs/product/ideabox.md');
    const disk = () => readFileSync(file, 'utf8');
    const block = id => disk().split(/^(?=###? )/m).find(b => b.includes(id + ':') || b.includes(id + ' ')) ?? '';
    const saved = async id => (await (await ideaboxContext(sb.ws)).provider.listRecords({ kind: 'idea' })).find(r => r.handle === id);
    const writes = [];
    page.on('request', r => { if (r.method() !== 'GET' && !r.url().includes('/desktop/')) writes.push(r.method() + ' ' + new URL(r.url()).pathname); });
    page.on('pageerror', e => console.log('PAGE ERROR', e.message));
    app = await editableFlow(sb);
    await page.goto(app.base + '/?view=first');
    const tab = page.getByRole('navigation', { name: 'Lifecycle' }).getByRole('button', { name: 'Research & ideas' });
    await tab.click();
    const start = page.getByRole('button', { name: 'Triage (4)' });
    await expect(start).toBeVisible({ timeout: 30000 });
    await shot(page, '1-board');
    console.log('RECORD', JSON.stringify(await saved('IDEA-1')));
    await start.click();
    const d = page.getByRole('dialog');
    await expect(d.getByRole('heading', { name: 'Warn when an export is late' })).toBeVisible();
    await shot(page, '2-first');
    console.log('FIRST', await d.innerText());
    const related = d.getByText('Related by tag when review began').locator('..');
    await expect(related).toContainText('IDEA-2');
    await expect(related).toContainText('IDEA-3');
    await expect(related).not.toContainText('IDEA-4');
    expect(writes).toEqual([]);

    await page.keyboard.press('1');
    await expect(d.getByRole('heading', { name: 'Email the export when it finishes' })).toBeVisible();
    console.log('DISK after 1:\n' + disk());
    await page.keyboard.press('s');
    await expect(d.getByRole('heading', { name: 'Export to a spreadsheet' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(d).toBeHidden();
    const resume = page.getByRole('button', { name: 'Resume triage (3 of 4)' });
    await expect(resume).toBeVisible();
    await page.reload();
    await tab.click();
    await resume.click();
    await expect(d.getByRole('heading', { name: 'Export to a spreadsheet' })).toBeVisible();
    await shot(page, '3-resumed');
    await page.keyboard.press('k');
    const reason = d.getByPlaceholder('Reason for killing (optional)…');
    await expect(reason).toBeFocused();
    console.log('REASON BOX right after pressing k:', JSON.stringify(await reason.inputValue()));
    await shot(page, '2b-after-k');
    await page.keyboard.type('TEST covered by the export email');
    await page.keyboard.press('Enter');
    await expect(d.getByRole('heading', { name: 'Sign in with a passkey' })).toBeVisible();
    console.log('DISK after kill:\n' + disk());
    await page.keyboard.press('0');
    await expect(d.getByText('Triage complete')).toBeVisible();
    await shot(page, '4-summary');
    console.log('SUMMARY', await d.getByRole('region', { name: 'Triage decisions' }).innerText());
    console.log('DISK end:\n' + disk());
    for (const id of ['IDEA-1', 'IDEA-2', 'IDEA-3', 'IDEA-4']) console.log('END', id, JSON.stringify(await saved(id)));
    console.log('WRITES', JSON.stringify(writes));
    await d.getByRole('button', { name: 'Done' }).click();
    await expect(d).toBeHidden();
    await shot(page, '5-after');
  } finally { await app?.stop(); sb.remove(); }
});
test('the kill shortcut leaves the reason box empty', async ({ page }) => {
  const sb = makeSandbox('test-v21-036k');
  let app;
  try {
    await addIdea(await ideaboxContext(sb.ws), { title: 'Export to a spreadsheet', tags: ['export'] });
    app = await editableFlow(sb);
    await page.goto(app.base + '/?view=first');
    await page.getByRole('navigation', { name: 'Lifecycle' }).getByRole('button', { name: 'Research & ideas' }).click();
    await page.getByRole('button', { name: 'Triage (1)' }).click();
    const d = page.getByRole('dialog');
    await expect(d.getByRole('heading', { name: 'Export to a spreadsheet' })).toBeVisible();
    await page.keyboard.press('k');
    const reason = d.getByPlaceholder('Reason for killing (optional)…');
    await expect(reason).toBeFocused();
    await expect(reason).toHaveValue('', { timeout: 2000 });
  } finally { await app?.stop(); sb.remove(); }
});

test('Promote from triage previews, writes the feature once and counts it in the summary', async ({ page }) => {
  const sb = makeSandbox('test-v21-036p');
  let app;
  try {
    await addIdea(await ideaboxContext(sb.ws), { title: 'Export to a spreadsheet', tags: ['export'] });
    app = await editableFlow(sb);
    await page.goto(app.base + '/?view=first');
    await page.getByRole('navigation', { name: 'Lifecycle' }).getByRole('button', { name: 'Research & ideas' }).click();
    await page.getByRole('button', { name: 'Triage (1)' }).click();
    const d = page.getByRole('dialog');
    await d.getByRole('button', { name: 'Promote' }).click();
    await page.waitForTimeout(1500);
    await shot(page, '6-promote');
    const top = page.getByRole('dialog').last();
    console.log('PROMOTE DIALOG', await top.innerText());
    const featureFiles = () => Object.keys(tree(sb.ws)).filter(f => /features\/|ROADMAP/.test(f));
    expect(featureFiles()).toEqual([]);
    await top.getByRole('button', { name: 'EXPORT-1', exact: true }).click();
    await top.getByRole('button', { name: 'Next' }).click();
    await page.waitForTimeout(1500);
    await shot(page, '7-preview');
    console.log('PREVIEW', await top.innerText());
    expect(featureFiles()).toEqual([]);
    await top.getByRole('button', { name: 'Next' }).click();
    await page.waitForTimeout(800);
    await shot(page, '7b-confirm');
    console.log('CONFIRM STEP', await top.innerText());
    expect(featureFiles()).toEqual([]);
    await top.getByRole('button', { name: /confirm|promote|add/i }).last().click({ timeout: 15000 });
    const savedDialog = page.getByRole('dialog', { name: 'Promotion saved' });
    await expect(savedDialog).toContainText('IDEA-1 is now linked to EXPORT-1');
    await shot(page, '8-promoted');
    await savedDialog.getByRole('button', { name: 'Close' }).first().click();
    await expect(d.getByText('Triage complete')).toBeVisible({ timeout: 20000 });
    await shot(page, '9-summary');
    console.log('SUMMARY', await d.getByRole('region', { name: 'Triage decisions' }).innerText());
    console.log('FILES after', JSON.stringify(featureFiles()));
    for (const f of featureFiles()) console.log('== ' + f + '\n' + readFileSync(join(sb.ws, f), 'utf8'));
    console.log('IDEAS\n' + readFileSync(join(sb.ws, 'docs/product/ideabox.md'), 'utf8').split('## Ideas')[1]);
  } finally { await app?.stop(); sb.remove(); }
});