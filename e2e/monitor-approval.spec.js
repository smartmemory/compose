import { expect, test } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { project } from './decision-project.mjs';

async function request({ ws, openGate, base }, name) {
  const artifact = 'test-' + name + '.md';
  writeFileSync(join(ws, artifact), '# Review ' + name + '\nMarch copy');
  const gate = await openGate({ flowId: 'test-' + name, stepId: 'report', artifact,
    summary: 'Check ' + name, fromPhase: 'draft', toPhase: 'review' });
  const endpoint = base + '/api/vision/gates/' + encodeURIComponent(gate.id);
  return { gate, endpoint };
}
const monitor = page => page.getByRole('region', { name: 'Project approvals' });
const read = async (page, item) => (await page.request.get(item.endpoint)).json();

test('Monitor opens one of two report approvals behind several questions, preserving the original evidence', async ({ page }) => {
  await project(page, async env => {
    const snapshot = readFileSync(env.queue);
    const first = await request(env, 'invoices');
    const second = await request(env, 'totals');
    const summary = page.getByTestId('monitor-personal');
    const target = monitor(page).getByRole('button', { name: /Check totals/ });
    await expect(target).toBeVisible({ timeout: 20000 });
    await expect(summary).toContainText(/Needs you\s*4/);
    const start = page.url();
    const exact = page.getByTestId('overview-approvals').getByRole('article').filter({ hasText: 'Check totals' });
    await target.press('Enter');
    await expect(exact).toBeFocused();
    await expect(exact.getByTestId('gate-controls')).toHaveAttribute('data-gate-id', second.gate.id);
    await expect(exact).toBeInViewport();
    await expect(page.getByTestId('overview-approvals').getByRole('article').first()).toBeFocused();
    expect(await exact.evaluate(el => el.compareDocumentPosition(document.querySelector('[data-testid="ask-test-format"]')) &
      Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
    await expect(exact.getByRole('heading', { name: 'Check totals' })).toBeVisible();
    expect(page.url()).not.toMatch(/invoices|totals|report|March/);
    await page.goBack();
    await expect(target).toBeFocused();
    await expect(page).toHaveURL(start);
    expect((await read(page, second)).status).toBe('pending');
    await target.click();
    await expect(exact).toBeFocused();
    await exact.getByTestId('gate-artifact-toggle').click();
    await expect(exact.getByTestId('gate-artifact-body')).toContainText('March copy');
    await exact.getByTestId('gate-approve').click();
    await expect(exact.getByTestId('gate-confirm')).toContainText(second.gate.reviewVersion);
    expect((await read(page, second)).status).toBe('pending');
    await exact.getByRole('button', { name: 'Confirm approval' }).click();
    await expect(page.getByTestId('approval-receipt')).toContainText('Approved');
    expect((await read(page, second)).reviewedVersion).toBe(second.gate.reviewVersion);
    expect((await read(page, first)).status).toBe('pending');
    await page.goBack();
    await expect(summary).toContainText(/Needs you\s*3/);
    await expect(target).toHaveCount(0);
    await expect(monitor(page).getByRole('button', { name: /Check invoices/ })).toBeVisible();
    expect(readFileSync(env.queue)).toEqual(snapshot);
  }, { openTask: false });
});

test('the narrow screen preserves a revision draft and requires a separate reason to stop another report', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await project(page, async env => {
    const snapshot = readFileSync(env.queue);
    const first = await request(env, 'balances');
    const second = await request(env, 'credits');
    const open = async (name) => {
      const target = monitor(page).getByRole('button', { name: 'Check ' + name });
      await expect(target).toBeVisible({ timeout: 20000 });
      expect(await target.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await target.click();
      const exact = page.getByTestId('overview-approvals').getByRole('article').filter({ hasText: 'Check ' + name });
      await expect(exact).toBeFocused();
      await expect(exact.getByRole('heading', { name: 'Check ' + name })).toBeInViewport();
      await expect(exact.getByTestId('gate-approve')).toBeInViewport();
      await exact.getByTestId('gate-artifact-toggle').click();
      await expect(exact.getByTestId('gate-artifact-body')).toContainText('March copy');
      return exact;
    };
    const draft = 'Check the balance at month end';
    const editing = await open('balances');
    await editing.getByTestId('gate-revise').click();
    await editing.getByTestId('gate-comment').fill(draft);
    await page.goBack();
    expect((await read(page, first)).status).toBe('pending');
    const stopping = await open('credits');
    await stopping.getByTestId('gate-kill').click();
    await expect(stopping.getByTestId('gate-comment')).toHaveValue('');
    await expect(stopping.getByTestId('gate-submit')).toBeDisabled();
    const reason = 'Withdrawn by the client';
    await stopping.getByTestId('gate-comment').fill(reason);
    expect((await read(page, second)).status).toBe('pending');
    await stopping.getByTestId('gate-submit').click();
    await expect(page.getByTestId('approval-receipt')).toContainText('Stopped');
    expect(await read(page, second)).toMatchObject({ status: 'resolved', outcome: 'kill',
      reviewedVersion: second.gate.reviewVersion, comment: reason });
    await page.goBack();
    const back = await open('balances');
    await back.getByTestId('gate-revise').click();
    await expect(back.getByTestId('gate-comment')).toHaveValue(draft);
    await back.getByTestId('gate-submit').click();
    await expect(page.getByTestId('approval-receipt')).toContainText('Revision requested');
    expect(await read(page, first)).toMatchObject({ status: 'resolved', outcome: 'revise',
      reviewedVersion: first.gate.reviewVersion, comment: draft });
    await page.goBack();
    await expect(monitor(page)).toHaveCount(0);
    await expect(page.getByTestId('monitor-personal')).toContainText(/Needs you\s*2/);
    expect(readFileSync(env.queue)).toEqual(snapshot);
  }, { openTask: false });
});
