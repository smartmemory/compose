// Use the real gate, document and decision history in a disposable project.
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { project } from './decision-project.mjs';

async function openReport(page, { drawer, ws, openGate }) {
  const artifact = 'test-report.md';
  writeFileSync(join(ws, artifact), '# Monthly totals\nReviewed copy for March.\n');
  const gate = await openGate({ flowId: 'test-totals', stepId: 'report', artifact,
    summary: 'Check monthly totals', fromPhase: 'draft', toPhase: 'review' });
  await drawer.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByTestId('overview-nav-review').first().click();
  const approvals = page.getByTestId('overview-approvals');
  await expect(approvals.getByTestId('gate-approve')).toBeEnabled();
  return { gate, approvals, replace: () => writeFileSync(join(ws, artifact), 'Unapproved April draft') };
}

test('an approval in Decisions opens its original reviewed document from the receipt after restart', async ({ page }) => {
  await project(page, async env => {
    const { gate, approvals, replace } = await openReport(page, env);
    await approvals.getByTestId('gate-approve').click();
    await approvals.getByRole('button', { name: 'Confirm approval' }).click();
    await expect(approvals).toHaveCount(0);
    const receipt = page.getByTestId('approval-receipt');
    await expect(receipt).toBeFocused();
    await expect(receipt).toContainText('Approved');
    await expect(receipt).toContainText(gate.reviewVersion.slice(0, 12));
    replace();
    await receipt.getByRole('button', { name: 'View result' }).press('Enter');
    await expect(page.getByTestId('decision-event')).toContainText('Check monthly totals');
    await env.restart();
    const saved = page.getByTestId('decision-event');
    await expect(saved).toHaveCount(1);
    await expect(saved).toContainText('Approval · Approved');
    await saved.getByText('Record', { exact: true }).click();
    await expect(saved).toContainText(gate.reviewVersion);
    const source = saved.getByRole('link', { name: 'Read reviewed document' });
    await expect(source).toBeVisible();
    const [original] = await Promise.all([page.waitForEvent('popup'), source.click()]);
    try {
      await expect(original.getByTestId('gate-page')).toContainText('Reviewed copy for March');
      await expect(original.getByTestId('gate-page')).not.toContainText('April');
    } finally { await original.close(); }
    expect(env.read()).toHaveLength(2);
  });
});

test('a lost revise reply shows the recorded outcome without a second write or a claim of authorship', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await project(page, async env => {
    const { gate, approvals } = await openReport(page, env);
    const network = await page.context().newCDPSession(page);
    let responses = 0;
    try {
      await network.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/vision/gates/*/resolve', requestStage: 'Response' }] });
      network.on('Fetch.requestPaused', async ({ requestId }) => {
        responses++;
        await network.send('Fetch.failRequest', { requestId, errorReason: 'ConnectionReset' });
      });
      await approvals.getByTestId('gate-revise').click();
      await approvals.getByTestId('gate-comment').fill('Check the invoice count');
      await approvals.getByTestId('gate-submit').click();
      const receipt = page.getByTestId('approval-receipt');
      await expect(receipt).toContainText('Revision requested');
      await expect(receipt).toContainText('Verified from the saved record');
      await expect(receipt).not.toContainText(/your (answer|response|decision)/i);
      await expect(receipt).toContainText(gate.reviewVersion.slice(0, 12));
      expect(await receipt.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await receipt.getByRole('button', { name: 'View result' }).click();
      const event = page.getByTestId('decision-event');
      await expect(event).toContainText('Check the invoice count');
      expect(page.url()).not.toMatch(/invoice|totals%20report/);
      await page.goBack();
      await expect(receipt).toBeVisible();
      await expect(approvals).toHaveCount(0);
      expect(responses).toBe(1);
      expect(env.read()).toHaveLength(2);
    } finally { await network.detach(); }
  });
});

test('a late approval receipt preserves the rest of a comment on another request', async ({ page }) => {
  await project(page, async env => {
    for (const name of ['totals', 'invoices']) {
      const artifact = 'test-' + name + '.md';
      writeFileSync(join(env.ws, artifact), '# Review ' + name + '\n');
      await env.openGate({ flowId: 'test-' + name, stepId: 'report', artifact,
        summary: 'Check ' + name, fromPhase: 'draft', toPhase: 'review' });
    }
    await env.drawer.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByTestId('overview-nav-review').first().click();
    const panel = page.getByTestId('overview-approvals');
    const rows = panel.getByRole('article');
    await expect(rows).toHaveCount(2);
    // Delay a real request until the user has started typing elsewhere.
    const route = '**/api/vision/gates/*/resolve';
    let release;
    const paused = new Promise(resolve => { release = resolve; });
    let posts = 0;
    const hold = async request => {
      posts++;
      await paused;
      await request.continue();
    };
    await page.route(route, hold);
    try {
      await rows.first().getByTestId('gate-approve').click();
      await rows.first().getByRole('button', { name: 'Confirm approval' }).click();
      await expect.poll(() => posts).toBe(1);
      await rows.last().getByTestId('gate-revise').click();
      const comment = panel.getByTestId('gate-comment');
      await comment.fill('Check the invoice count');
      await expect(comment).toBeFocused();
      release();
      await expect(page.getByTestId('approval-receipt')).toContainText('Approved');
      await expect(comment).toBeFocused();
      await page.keyboard.type(' and the totals for March');
      await expect(comment).toHaveValue('Check the invoice count and the totals for March');
      await expect(rows).toHaveCount(1);
      expect(posts).toBe(1);
    } finally {
      release();
      await page.unroute(route, hold);
    }
  });
});
