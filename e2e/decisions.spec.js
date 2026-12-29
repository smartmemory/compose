import { test, expect } from '@playwright/test';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { project, line, format, date, makeRun, unit } from './decision-project.mjs';

test('a blocked task returns to the same attempt with a verified answer and remaining blockers', async ({ page }) => {
  await project(page, async ({ read, records, drawer, restart }) => {
    await drawer.getByRole('button', { name: /Which format/ }).click();
    const row = page.getByTestId('ask-test-format');
    await expect(page.locator('[data-testid^=ask-test-]').first()).toHaveAttribute('data-testid', 'ask-test-format');
    await row.getByRole('button', { name: 'CSV' }).click();
    expect(read()).toHaveLength(2);
    await row.getByRole('button', { name: 'Cancel' }).click();
    expect(read()).toHaveLength(2);
    await row.getByRole('button', { name: 'PDF' }).click();
    await row.getByRole('button', { name: 'Send' }).click();
    await expect(row).toHaveCount(0);
    await expect(page.getByTestId('decision-receipt')).toContainText('Which cutoff');
    expect(read()).toHaveLength(3);
    expect(read().at(-1)).toMatchObject({ id: format.id, status: 'closed', unit });
    expect(read().at(-1).answer).toContain('PDF');
    await page.getByRole('button', { name: 'Return to task' }).click();
    const receipt = drawer.getByRole('region', { name: 'Decision outcome' });
    await expect(receipt).toContainText('PDF');
    await expect(receipt).toContainText('This question no longer blocks ' + unit);
    await expect(receipt).not.toContainText('Cleared the decision hold');
    await expect(receipt).toContainText('1 other question still waiting');
    await expect(receipt).toContainText('Task status · Held');
    await expect(drawer).toContainText('Attempt 2');
    await expect(drawer).toContainText('step failed');
    await restart();
    await expect(receipt).toContainText('PDF', { timeout: 30000 });
    expect(records().filter(r => r.id === format.id).map(r => r.state)).toEqual(['done']);
    await drawer.getByRole('button', { name: /Which cutoff/ }).click();
    const reply = page.getByTestId('ask-test-date');
    await reply.getByRole('textbox').fill('December 31');
    await reply.getByRole('button', { name: 'Send' }).click();
    await expect(reply).toHaveCount(0);
    expect(read().at(-1).answer).toContain('December 31');
    await page.goBack();
    await expect(receipt).toContainText('December 31');
    await expect(receipt).toContainText('No other recorded questions');
    await expect(receipt).toContainText('Task status · Held');
    await expect(drawer).toContainText('Attempt 2');
    expect(read()).toHaveLength(4);
    expect(records().filter(r => r.kind === 'ask' && r.state === 'done').map(r => r.id).sort()).toEqual([date.id, format.id]);
    expect(page.url()).not.toContain('December');
  });
});

test('a new attempt or re-posted question cannot inherit the selected reply', async ({ page }) => {
  await project(page, async ({ drawer, read, run, queue }) => {
    await drawer.getByRole('button', { name: /Which cutoff/ }).click();
    const row = page.getByTestId('ask-test-date');
    await row.getByRole('textbox').fill('Old cutoff');
    appendFileSync(queue, line({ ...date, ts: Date.now() / 1000, text: 'QUESTION: Which interval?' }));
    await row.getByRole('button', { name: 'Send' }).click();
    await expect(row).toContainText('changed');
    expect(read().filter(r => r.status === 'closed')).toHaveLength(0);
    await page.reload();
    await expect(page.getByText(/original question/i)).toBeVisible();
    await expect(row.getByRole('textbox')).toHaveValue('');
    await page.goBack();
    await drawer.getByRole('button', { name: /Which format/ }).click();
    const choices = page.getByTestId('ask-test-format');
    await choices.getByRole('button', { name: 'CSV' }).click();
    writeFileSync(run, JSON.stringify(makeRun(3)));
    await choices.getByRole('button', { name: 'Send' }).click();
    await expect(choices).toContainText('changed');
    expect(read().filter(r => r.status === 'closed')).toHaveLength(0);
    await page.reload();
    await expect(page.getByText(/original task or attempt is unavailable/i)).toBeVisible();
    await expect(choices.getByRole('button', { name: 'CSV' })).toBeDisabled();
  });
});

test('a lost write response reconciles on a narrow screen without a second send', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await project(page, async ({ read, drawer }) => {
    await drawer.getByRole('button', { name: /Which cutoff/ }).click();
    const row = page.getByTestId('ask-test-date');
    await expect(row).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    expect(await row.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    let writes = 0;
    await page.route('**/api/fleet/owner-answer', async route => {
      writes += 1;
      await route.fetch(); // deliver the actual POST, discard only the response
      await route.abort('connectionreset');
    });
    await row.getByRole('textbox').fill('Use the last reporting month');
    await row.getByRole('button', { name: 'Send' }).click();
    const status = page.getByTestId('waiting-on-you').getByRole('status');
    await expect(status).toContainText('Use the last reporting month');
    await expect(status).toBeFocused();
    await page.getByRole('button', { name: 'Return to task' }).click();
    await expect(drawer).toContainText('Use the last reporting month');
    expect(writes).toBe(1);
    expect(read()).toHaveLength(3);
    await expect(drawer.getByRole('button', { name: /Which format/ })).toBeVisible();
  });
});

test('Decisions opens an approval inline and records only the reviewed version', async ({ page }) => {
  await project(page, async ({ drawer, base, ws, read, openGate }) => {
    const file = 'test-acceptance.md';
    writeFileSync(join(ws, file), '# Test export\nReview monthly totals.\n');
    const url = base + '/api/vision/gates';
    const gate = await openGate({ flowId: 'test-monthly', stepId: 'export_review',
      artifact: file, summary: 'Check monthly export totals', fromPhase: 'draft', toPhase: 'review' });
    expect(gate.reviewVersion).toBeTruthy();
    const check = async () => (await page.request.get(url + '/' + encodeURIComponent(gate.id))).json();
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByTestId('overview-nav-review').first().click();
    const approvals = page.getByTestId('overview-approvals');
    await expect(approvals).toContainText('Check monthly export totals', { timeout: 15000 });
    await expect(approvals.getByTestId('gate-artifact-toggle')).toBeVisible();
    await approvals.getByTestId('gate-artifact-toggle').click();
    await expect(approvals.getByTestId('gate-artifact-body')).toContainText('Review monthly totals');
    await approvals.getByTestId('gate-approve').click();
    await expect(approvals.getByTestId('gate-confirm')).toContainText(gate.reviewVersion);
    expect((await check()).status).toBe('pending');
    await approvals.getByRole('button', { name: 'Cancel' }).click();
    expect((await check()).status).toBe('pending');
    await approvals.getByTestId('gate-approve').click();
    await approvals.getByRole('button', { name: 'Confirm approval' }).click();
    await expect(approvals).toHaveCount(0);
    const final = await check();
    expect(final.reviewedVersion).toBe(gate.reviewVersion);
    expect(final.status).not.toBe('pending');
    expect(read()).toHaveLength(2);
  });
});

test('clearing the last question reveals the ready task without starting it or clearing a sibling', async ({ page }) => {
  await project(page, async ({ read, drawer, run, queue }) => {
    const initial = readFileSync(run, 'utf8');
    await drawer.getByRole('button', { name: /Which cutoff/ }).click();
    const row = page.getByTestId('ask-test-date');
    await row.getByRole('textbox').fill('Month end');
    await row.getByRole('button', { name: 'Send' }).click();
    await expect(row).toHaveCount(0);
    await page.getByRole('button', { name: 'Return to task' }).click();
    const receipt = drawer.getByRole('region', { name: 'Decision outcome' });
    await expect(receipt).toContainText('Month end');
    await expect(receipt).toContainText('No other recorded questions');
    await expect(receipt).toContainText('Task status · Ready');
    await expect(receipt).toContainText('This reply did not start the task.');
    await expect(drawer).toContainText('Review the export');
    expect(readFileSync(run, 'utf8')).toBe(initial);
    expect(read().map(r => [r.id, r.status])).toEqual([
      [date.id, 'open'], [format.id, 'open'], [date.id, 'closed'],
    ]);
    const intact = readFileSync(queue, 'utf8');
    appendFileSync(queue, 'incomplete write\n');
    await page.reload();
    await expect(receipt).toContainText('Could not verify the owner queue', { timeout: 30000 });
    await expect(receipt).not.toContainText(/Cleared|no longer blocks/);
    writeFileSync(queue, intact);
    await receipt.getByRole('button', { name: 'Check again' }).click();
    await expect(receipt).toContainText('Task status · Ready');
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    const waiting = page.getByRole('region', { name: 'Tasks waiting on a decision' });
    await expect(waiting.getByRole('button')).toHaveCount(1);
    await expect(waiting).toContainText('TEST-CHECK-1');
    expect(read()).toHaveLength(3);
  }, { ready: true });
});

test('a draft on the unfiltered Decisions page stays on one attempt only', async ({ page }) => {
  await project(page, async ({ drawer, run, read }) => {
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByTestId('overview-nav-review').first().click();
    const row = page.getByTestId('ask-test-date');
    await row.getByRole('textbox').fill('Use this attempt only');
    const refresh = async () => {
      const loaded = page.waitForResponse(r => new URL(r.url()).pathname === '/api/efforts');
      await page.getByRole('button', { name: 'Refresh data' }).click();
      expect((await loaded).status()).toBe(200);
    };
    await refresh();
    await expect(row.getByRole('textbox')).toHaveValue('Use this attempt only');
    writeFileSync(run, JSON.stringify(makeRun(3)));
    await refresh();
    await expect(row.getByRole('textbox')).toHaveValue('');
    expect(read()).toHaveLength(2);
  });
});

test('a changed approval stays pending until the new evidence is reviewed in Decisions', async ({ page }) => {
  await project(page, async ({ drawer, base, ws, openGate }) => {
    const file = 'test-changed-report.md';
    const revise = frequency => writeFileSync(join(ws, file), '# Test report\nReview ' + frequency + ' totals.\n');
    revise('monthly');
    const gate = await openGate({ flowId: 'test-changed', stepId: 'recheck',
      artifact: file, summary: 'Check report totals', fromPhase: 'draft', toPhase: 'review' });
    const url = base + '/api/vision/gates/' + encodeURIComponent(gate.id);
    const check = async () => (await page.request.get(url)).json();
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByTestId('overview-nav-review').first().click();
    const approvals = page.getByTestId('overview-approvals');
    const approve = approvals.getByTestId('gate-approve');
    await approve.click();
    await expect(approvals.getByTestId('gate-confirm')).toContainText(gate.reviewVersion);
    revise('daily');
    await approvals.getByRole('button', { name: 'Confirm approval' }).click();
    await expect(approvals.getByRole('button', { name: 'Review latest version' })).toBeVisible();
    await expect(approve).toBeDisabled();
    const newer = await check();
    expect(newer.status).toBe('pending');
    expect(newer.reviewVersion).not.toBe(gate.reviewVersion);
    await approvals.getByRole('button', { name: 'Review latest version' }).click();
    await expect(approvals.getByTestId('gate-artifact-body')).toContainText('Review daily totals');
    await approve.click();
    await expect(approvals.getByTestId('gate-confirm')).toContainText(newer.reviewVersion);
    await approvals.getByRole('button', { name: 'Confirm approval' }).click();
    await expect(approvals).toHaveCount(0);
    expect((await check()).reviewedVersion).toBe(newer.reviewVersion);
  });
});
