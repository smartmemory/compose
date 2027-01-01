// Flow 093, resolve a gate in place: Alerts, the matching gate, its evidence, then an allowed answer with a comment.
// A person answers from the tray without leaving the page. Dismissing an alert is not an answer, and an old reading is refused.
import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';
import { shot } from './v21-proof.mjs';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');

/** One gate for each name, each on a document of its own, and the tray open on the Flow page. */
async function tray(page, names, body) {
  const sb = makeSandbox('test-v21-proof-093');
  let app;
  try {
    const write = (name, text) => writeFileSync(join(sb.ws, name + '.md'), '# Export ' + name + '\n\n' + text + '\n');
    for (const name of names) write(name, 'First text.');
    app = await editableFlow(sb);
    page.setDefaultTimeout(10000);
    await page.goto(app.base + '/?view=first&tab=work');
    await expect(page.getByRole('heading', { name: 'Flow' }).first()).toBeVisible({ timeout: 30000 });
    const ids = {};
    const open = async (name, round = 1) => {
      ids[name] = (await app.openGate({ round, flowId: 'test-export', stepId: name, artifact: name + '.md', summary: 'Approve the export ' + name, fromPhase: name, toPhase: 'next' })).id;
    };
    for (const name of names) await open(name);
    const gates = () => JSON.parse(readFileSync(join(sb.ws, '.compose/data/vision-state.json'), 'utf8')).gates;
    const state = name => { const g = gates().find(x => x.id === ids[name]); return [g.status, g.outcome ?? null, g.comment ?? null]; };
    const chip = page.getByTestId('notify-chip'), box = page.getByTestId('notify-tray');
    const row = name => box.getByTestId('notify-row').filter({ hasText: 'Approve the export ' + name });
    await expect(chip).toContainText(names.length + ' alert', { timeout: 30000 });
    await chip.click();
    await body({ write, open, state, chip, box, row });
  } finally { await app?.stop(); sb.remove(); }
}

const WAITING = ['pending', null, null];

test('each gate is answered in the tray with its own evidence, and only that gate changes', async ({ page }) => {
  await tray(page, ['design', 'plan', 'report'], async ({ write, open, state, chip, box, row }) => {
    await expect(row('plan')).toContainText('What changed in plan.md');
    await shot(page, '1-tray');

    // The evidence changes under the reader: the reading that was shown cannot approve it.
    write('plan', 'Second text.');
    await row('plan').getByTestId('gate-approve').click();
    const latest = row('plan').getByRole('button', { name: 'Review latest version' });
    await expect(latest).toBeVisible();
    await shot(page, '2-stale');
    expect(state('plan')).toEqual(WAITING);
    await latest.click();
    const [version] = await Promise.all([page.context().waitForEvent('page'), row('plan').getByText('Open this version').click()]);
    await expect(version.getByText('Second text.').first()).toBeVisible({ timeout: 30000 });
    await version.close();
    await row('plan').getByTestId('gate-approve').click();
    await expect.poll(() => state('plan')[1]).toBe('approve');
    await expect(row('plan')).toHaveCount(0);
    expect([state('design'), state('report')]).toEqual([WAITING, WAITING]);

    // Sent back with a comment; the next round shows the lines that changed.
    await row('design').getByTestId('gate-revise').click();
    await row('design').getByTestId('gate-comment').fill('Name the export columns');
    await row('design').getByTestId('gate-submit').click();
    await expect.poll(() => state('design')).toEqual(['resolved', 'revise', 'Name the export columns']);
    write('design', 'First text.\n\nColumns: account, balance.');
    await open('design', 2);

    await page.reload();
    await expect(chip).toContainText('2 alerts', { timeout: 30000 });
    await chip.click();
    await expect(row('plan')).toHaveCount(0);
    await expect(row('design').getByTestId('gate-change-lines')).toContainText('Columns: account, balance.');
    await expect(row('design')).toContainText('Name the export columns');
    await shot(page, '3-round-two');
    await row('design').getByTestId('gate-approve').click();
    await expect.poll(() => state('design')[1]).toBe('approve');

    // Stopping needs a reason.
    await row('report').getByTestId('gate-kill').click();
    await expect(row('report').getByTestId('gate-submit')).toBeDisabled();
    expect(state('report')).toEqual(WAITING);
    await row('report').getByTestId('gate-comment').fill('Report is not needed');
    await row('report').getByTestId('gate-submit').click();
    await expect.poll(() => state('report')).toEqual(['resolved', 'kill', 'Report is not needed']);
    await expect(box.getByTestId('notify-row')).toHaveCount(0);
    expect(new URL(page.url()).search).toBe('?view=first&tab=work');
    await shot(page, '4-empty');
    await page.keyboard.press('Escape');
    await expect(box).toHaveCount(0);
    // The same button as before the answers: the count is unknown for a moment after the last one, and the header must not rebuild it.
    await expect(chip).toBeFocused();
  });
});

test('dismissing an alert approves nothing, and the gate can still be found and answered in Review', async ({ page }) => {
  await tray(page, ['notes'], async ({ state, chip, row }) => {
    const kept = page.waitForResponse(r => new URL(r.url()).pathname === '/api/notify/state' && r.request().method() === 'POST');
    await row('notes').getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(row('notes')).toHaveCount(0);
    const answer = await kept;
    expect(answer.status()).toBe(200);
    expect(state('notes')).toEqual(WAITING);
    await shot(page, '5-dismissed');
    await page.reload();
    await expect(page.getByRole('button', { name: /1 approval waiting/ })).toBeVisible({ timeout: 30000 });
    await page.getByTestId('overview-nav-review').first().click();
    const main = page.locator('main').last();
    await expect(main).toContainText('Approve the export notes', { timeout: 30000 });
    await expect(main).not.toContainText('could not be read', { timeout: 30000 });
    await shot(page, '6-review-after-dismiss');
    await main.getByTestId('gate-approve').click();
    expect(state('notes')).toEqual(WAITING);
    await main.getByRole('button', { name: 'Confirm approval' }).click();
    await expect.poll(() => state('notes')[1]).toBe('approve');
  });
});

// A dismissed alert is not an answer: the chip and the tray say what still waits, and the count leads to where it is answered.
test('the header does not say all is clear while an approval waits', async ({ page }) => {
  await tray(page, ['notes'], async ({ state, chip, box, row }) => {
    await row('notes').getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(row('notes')).toHaveCount(0);
    await expect(box).toContainText('No open alerts. 1 approval waiting');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /1 approval waiting/ }).first().click();
    await expect(box).toBeVisible();
    await expect(chip).toContainText('1 approval waiting');
    await expect(page.getByText('All clear')).toHaveCount(0);
    const waiting = box.getByTestId('notify-row-cleared').filter({ hasText: 'Approve the export notes' });
    await expect(waiting).toContainText('dismissed');
    await shot(page, '7-count-opens-the-approval');
    expect(state('notes')).toEqual(WAITING);
    await waiting.getByTestId('gate-approve').click();
    await expect.poll(() => state('notes')[1]).toBe('approve');
    await expect(chip).toContainText('All clear', { timeout: 20000 });
    await shot(page, '8-answered');
  });
});
