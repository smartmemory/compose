// Flow 030, review a pending project gate: project home, the pending gate, what changed in its document, then the decision.
// The whole way with approve, revise and stop is in v21-acceptance-030. Here: the same gate open in two windows, a comment
// that is required, and a decision that cannot be saved.
import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';
import { shot } from './v21-proof.mjs';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');

async function pending(page, body) {
  const sb = makeSandbox('test-v21-proof-030');
  let app;
  try {
    writeFileSync(join(sb.ws, 'design.md'), '# Export design\n\nColumns: account, balance.\n');
    app = await editableFlow(sb);
    const gate = await app.openGate({ flowId: 'test-export', stepId: 'design', artifact: 'design.md', summary: 'Approve the export design', fromPhase: 'design', toPhase: 'plan' });
    const open = async window => {
      window.setDefaultTimeout(10000);
      await window.goto(app.base + '/?view=first');
      await window.getByRole('region', { name: 'Project approvals' }).getByRole('button', { name: /Approve the export design/ }).click({ timeout: 30000 });
      const card = window.getByTestId('overview-approvals');
      await expect(card.getByTestId('gate-approve')).toBeVisible();
      return card;
    };
    const record = () => JSON.parse(readFileSync(join(sb.ws, '.compose/data/vision-state.json'), 'utf8')).gates.find(g => g.id === gate.id);
    await body({ card: await open(page), open, record });
  } finally { await app?.stop(); sb.remove(); }
}

test('the gate shows its document, its answer is saved with the reason, and a second window cannot answer it again', async ({ page, context }) => {
  await pending(page, async ({ card, open, record }) => {
    await expect(card).toContainText('design.md');
    await expect(card).toContainText('This is the first version');
    const second = await context.newPage();
    const other = await open(second);

    await card.getByTestId('gate-revise').click();
    await card.getByTestId('gate-comment').fill('Add the currency column');
    await card.getByTestId('gate-submit').click();
    await expect(page.getByTestId('approval-receipt')).toContainText('Revision requested');
    const saved = record();
    await shot(page, '0-receipt');
    expect(saved).toMatchObject({ status: 'resolved', outcome: 'revise', comment: 'Add the currency column' });

    // The other window learns of it, or is refused. Either way the first answer stands and no approval is claimed.
    const approve = other.getByTestId('gate-approve');
    if (await approve.isVisible()) {
      await approve.click({ timeout: 3000 }).catch(() => {});
      await other.getByRole('button', { name: 'Confirm approval' }).click({ timeout: 3000 }).catch(() => {});
    }
    await expect(second.getByTestId('approval-receipt').filter({ hasText: 'Approved' })).toHaveCount(0);
    await shot(second, '1-second-window');
    await expect(second.getByTestId('gate-approve')).toHaveCount(0);
    expect(record()).toEqual(saved);

    await page.reload();
    await expect(page.locator('main').last()).not.toContainText('Loading', { timeout: 30000 });
    await expect(page.getByTestId('gate-approve')).toHaveCount(0);
    await shot(page, '2-reloaded');
    await expect(page.locator('main').last()).toContainText('No questions wait on you.');
    await page.locator('main').last().getByText('History', { exact: true }).click();
    await expect(page.locator('main').last()).toContainText('Add the currency column', { timeout: 15000 });
    await shot(page, '2b-history');
    expect(record()).toEqual(saved);
  });
});

test('a decision that never reaches the server stays open, with the reason still in the field', async ({ page }) => {
  await pending(page, async ({ card, record }) => {
    const resolve = /\/api\/vision\/gates\/[^/]+\/resolve/;
    await page.route(resolve, route => route.abort());
    await card.getByTestId('gate-revise').click();
    await card.getByTestId('gate-comment').fill('Add the currency column');
    await card.getByTestId('gate-submit').click();
    await expect(card).toContainText('Not resolved');
    await shot(page, '3-not-sent');
    await expect(page.getByTestId('approval-receipt')).toHaveCount(0);
    await expect(card.getByTestId('gate-comment')).toHaveValue('Add the currency column');
    expect(record().status).toBe('pending');
    await page.unroute(resolve);
    await card.getByTestId('gate-submit').click();
    await expect(page.getByTestId('approval-receipt')).toContainText('Revision requested');
    expect(record()).toMatchObject({ status: 'resolved', outcome: 'revise', comment: 'Add the currency column' });
  });
});

// The reading of the page was taken before the answer, and the line must not speak for the time after it.
test('the page that shows the receipt of an answer does not say that no decision is recorded', async ({ page }) => {
  await pending(page, async ({ card, record }) => {
    await card.getByTestId('gate-revise').click();
    await card.getByTestId('gate-comment').fill('Add the currency column');
    await card.getByTestId('gate-submit').click();
    await expect(page.getByTestId('approval-receipt')).toContainText('Revision requested');
    expect(record().status).toBe('resolved');
    await expect(page.getByText('No decisions are recorded for this project yet')).toHaveCount(0, { timeout: 6000 });
    await shot(page, '4-answered');
  });
});
