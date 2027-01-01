import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';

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

const record = (sb, id) => JSON.parse(readFileSync(join(sb.ws, '.compose/data/vision-state.json'), 'utf8')).gates.find(g => g.id === id);

// V2.1 flow 030: review a pending project gate, from the project's home page.
test('project home leads to the pending gate, shows what changed, and records the decision', async ({ page }) => {
  test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
  const sb = makeSandbox('test-v21-030');
  let app;
  try {
    const doc = join(sb.ws, 'design.md');
    writeFileSync(doc, '# Export design\n\nColumns: account, balance.\n');
    app = await editableFlow(sb);
    page.setDefaultTimeout(10000);
    await page.goto(app.base + '/?view=first');
    await expect(page.getByRole('heading', { name: 'Monitor' }).first()).toBeVisible({ timeout: 30000 });
    const open = (round = 1) => app.openGate({ round, flowId: 'test-export', stepId: 'design', artifact: 'design.md', summary: 'Approve the export design', fromPhase: 'design', toPhase: 'plan' });
    const waiting = page.getByRole('region', { name: 'Project approvals' });
    const card = page.getByTestId('overview-approvals');

    const first = await open();
    await waiting.getByRole('button', { name: /Approve the export design/ }).click({ timeout: 30000 });
    await expect(card).toContainText('This is the first version');
    await shot(page, '1-first-version');
    await card.getByTestId('gate-revise').click();
    await card.getByTestId('gate-comment').fill('Add the currency column');
    await shot(page, '2-revise-comment');
    await card.getByTestId('gate-submit').click();
    await expect(page.getByTestId('approval-receipt')).toContainText('Revision requested');
    await shot(page, '3-revise-receipt');
    expect(record(sb, first.id)).toMatchObject({ status: 'resolved', outcome: 'revise', comment: 'Add the currency column' });

    writeFileSync(doc, '# Export design\n\nColumns: account, balance, currency.\n');
    const second = await open(2);
    expect(second.id).not.toBe(first.id);
    await page.getByTestId('overview-nav-home').first().click();
    await waiting.getByRole('button', { name: /Round 2/ }).click({ timeout: 30000 });
    await expect(card).toContainText('What changed in design.md');
    for (const text of ['Add the currency column', '- Columns: account, balance.', '+ Columns: account, balance, currency.', '1 line added, 1 line removed']) await expect(card).toContainText(text);
    await shot(page, '4-round-two');

    // The document changes while the reader is looking: the old reading must not approve it.
    writeFileSync(doc, '# Export design\n\nColumns: account, balance, currency, region.\n');
    await card.getByTestId('gate-approve').click();
    const confirm = card.getByRole('button', { name: 'Confirm approval' });
    if (await confirm.count()) await confirm.click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(3000);
    await expect(card).toContainText('The file, phase or policy changed since this gate was shown');
    await shot(page, '5-stale');
    console.log('STALE ' + await page.locator('main').last().innerText());
    expect(record(sb, second.id).status).toBe('pending');

    await page.reload();
    await expect(card).toContainText('+ Columns: account, balance, currency, region.', { timeout: 30000 });
    await card.getByTestId('gate-approve').click();
    await shot(page, '6-confirm');
    await card.getByRole('button', { name: 'Confirm approval' }).click();
    await expect(page.getByTestId('approval-receipt')).toContainText('Approved');
    await shot(page, '7-approved');
    expect(record(sb, second.id)).toMatchObject({ status: 'resolved', outcome: 'approve' });

    const third = await app.openGate({ flowId: 'test-export', stepId: 'plan', artifact: 'design.md', summary: 'Approve the export plan', fromPhase: 'plan', toPhase: 'build' });
    await page.getByTestId('overview-nav-home').first().click();
    await waiting.getByRole('button', { name: /Approve the export plan/ }).click({ timeout: 30000 });
    await card.getByTestId('gate-kill').click();
    await card.getByTestId('gate-comment').fill('Export is no longer needed');
    await shot(page, '8-kill-comment');
    await card.getByTestId('gate-submit').click();
    await expect(page.getByTestId('approval-receipt').first()).toContainText(/kill|stop/i);
    await shot(page, '9-killed');
    expect(record(sb, third.id)).toMatchObject({ status: 'resolved', outcome: 'kill', comment: 'Export is no longer needed' });

    await page.reload();
    await page.waitForTimeout(3000);
    await page.getByTestId('overview-nav-review').first().click();
    await page.locator('main').last().getByText('History', { exact: true }).click();
    await page.waitForTimeout(2500);
    await shot(page, '10-history');
    for (const text of ['3 records', 'Approval · Stopped', 'Approval · Approved', 'Approval · Revision requested', 'Add the currency column']) await expect(page.locator('main').last()).toContainText(text);
  } finally { await app?.stop(); sb.remove(); }
});

// One gate sent back for revision, then the next round opened, all from the page.
async function sentBack(page, body) {
  const sb = makeSandbox('test-v21-030f');
  let app;
  try {
    const doc = join(sb.ws, 'design.md');
    writeFileSync(doc, '# Export design\n\nColumns: account, balance.\n');
    app = await editableFlow(sb);
    page.setDefaultTimeout(10000);
    await page.goto(app.base + '/?view=first');
    const open = round => app.openGate({ round, flowId: 'test-export', stepId: 'design', artifact: 'design.md', summary: 'Approve the export design', fromPhase: 'design', toPhase: 'plan' });
    await open(1);
    await page.getByRole('region', { name: 'Project approvals' }).getByRole('button').first().click({ timeout: 30000 });
    const card = page.getByTestId('overview-approvals');
    await card.getByTestId('gate-revise').click();
    await card.getByTestId('gate-comment').fill('Add the currency column');
    await card.getByTestId('gate-submit').click();
    await expect(page.getByTestId('approval-receipt')).toContainText('Revision requested');
    await body({ page, card, open, doc });
  } finally { await app?.stop(); sb.remove(); }
}

test('the earlier version of a sent-back document is not called an approval', async ({ page }) => {
  test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
  await sentBack(page, async ({ card, open, doc }) => {
    writeFileSync(doc, '# Export design\n\nColumns: account, balance, currency.\n');
    await open(2);
    await page.getByTestId('overview-nav-home').first().click();
    await page.getByRole('region', { name: 'Project approvals' }).getByRole('button', { name: /Round 2/ }).click({ timeout: 30000 });
    await expect(card).toContainText('+ Columns: account, balance, currency.');
    await expect(card).not.toContainText('the approval before this one', { timeout: 2000 });
    await expect(card.getByTestId('gate-change-before')).toContainText('the version that was sent back');
    await shot(page, '12-round-two-before');
  });
});

test('Decisions does not say none are recorded right after one was', async ({ page }) => {
  test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
  await sentBack(page, async () => {
    await page.reload();
    await page.waitForTimeout(3000);
    await page.getByTestId('overview-nav-review').first().click();
    await page.waitForTimeout(3000);
    await shot(page, '11-needs-you-after');
    await expect(page.locator('main').last()).not.toContainText('No decisions are recorded for this project yet', { timeout: 2000 });
    await expect(page.locator('main').last()).toContainText('Nothing waits on you.');
  });
});
