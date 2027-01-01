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
import { copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// V2.1 flow 110: check status remotely on a phone (/m, Status tab).
// The server, route and page are the real ones. The machine-wide readers (sm_status.py, stratum fleet) are the
// repo's own fixture readers, and the owner queue is a disposable file, so no real session or ledger is read.
const FIX = fileURLToPath(new URL('../test/fixtures/fleet/', import.meta.url));

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

function seed(sb) {
  for (const f of ['sm-status.mjs', 'sm-status.json', 'stratum.mjs', 'shadow.jsonl']) copyFileSync(FIX + f, join(sb.work, f));
  const queue = join(sb.work, 'owner-queue.jsonl');
  writeFileSync(queue, JSON.stringify({ id: 'q-v21', status: 'open', ts: Math.floor(Date.now() / 1000) - 5400, by: 'lane-a-main', text: 'Pick the rollout order for the acceptance unit' }) + '\n');
  Object.assign(process.env, {
    COMPOSE_FLEET_PYTHON: process.execPath,
    COMPOSE_FLEET_SM_STATUS: join(sb.work, 'sm-status.mjs'),
    COMPOSE_FLEET_STRATUM_BIN: join(sb.work, 'stratum.mjs'),
    COMPOSE_FLEET_CADENCE_SHADOW: join(sb.work, 'shadow.jsonl'),
    COMPOSE_OWNER_QUEUE_FILE: queue,
  });
  return queue;
}

const gates = sb => {
  try { return JSON.parse(readFileSync(join(sb.ws, '.compose/data/vision-state.json'), 'utf8')).gates ?? []; } catch { return []; }
};

test('phone status tab shows the fleet readings and changes nothing', async ({ page, context }) => {
  test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
  const sb = makeSandbox('test-v21-110');
  let app;
  try {
    const queue = seed(sb);
    app = await editableFlow(sb);
    const posts = [];
    page.on('request', r => { if (r.method() !== 'GET') posts.push(r.method() + ' ' + new URL(r.url()).pathname); });
    const before = tree(sb.ws);
    const queueBefore = readFileSync(queue, 'utf8');
    await page.goto(app.base + '/m');
    const status = page.getByTestId('mobile-tab-status');
    await expect(status).toBeVisible();
    await expect(page.getByTestId('fleet-sessions')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('fleet-owner')).toContainText('Pick the rollout order for the acceptance unit');
    await page.waitForTimeout(1500);
    await shot(page, '1-top');
    for (const text of ['262K', '80 GB free', 'spend today $10 / $100 (10%)', 'The spending was not found.', 'fixture ledger line two', 'rows shown are a lower bound']) await expect(status).toContainText(text);
    // Logged for the record. The long-question test below is the one that asserts the question is not cut.
    const question = status.getByText('Pick the rollout order for the acceptance unit');
    const cut = () => question.evaluate(e => e.scrollWidth > e.clientWidth);
    console.log('QUESTION CUT ' + await cut());
    await question.tap();
    await page.waitForTimeout(500);
    console.log('QUESTION CUT AFTER TAP ' + await cut() + ' dialogs=' + await page.getByRole('dialog').count() + ' url=' + new URL(page.url()).pathname);
    await shot(page, '1b-after-tap');
    console.log('STATUS TEXT\n' + await status.innerText());
    console.log('CARDS ' + JSON.stringify(await status.locator('[data-testid^="fleet-"]').evaluateAll(els => els.map(e => e.getAttribute('data-testid')))));
    console.log('CONTROLS ' + JSON.stringify(await status.locator('button,a,input,select,summary,[role=button]').evaluateAll(els => els.map(e => e.tagName + ':' + e.textContent.slice(0, 40)))));
    console.log('OVERFLOW ' + await page.evaluate(() => document.documentElement.scrollWidth - innerWidth));
    const main = page.getByTestId('mobile-main');
    await main.hover();
    await page.mouse.wheel(0, 700);
    await page.waitForTimeout(300);
    await shot(page, '2-middle');
    await page.mouse.wheel(0, 3000);
    await page.waitForTimeout(300);
    await shot(page, '3-bottom');
    expect(tree(sb.ws)).toEqual(before);
    expect(readFileSync(queue, 'utf8')).toBe(queueBefore);
    console.log('WRITES ' + JSON.stringify(posts));

    // Health inspector, then the phone goes offline.
    await page.getByTestId('mobile-env-health-dot').tap();
    const health = page.getByTestId('mobile-env-health-detail');
    await expect(health).toBeVisible();
    await expect(health).toContainText('Read', { timeout: 60_000 });
    await shot(page, '4-health');
    console.log('HEALTH\n' + await health.innerText());
    await context.setOffline(true);
    await health.getByRole('button', { name: 'Refresh environment health' }).tap();
    await page.waitForTimeout(3000);
    await shot(page, '5-health-offline');
    await expect(health).toContainText('Last successful read');
    await expect(health).toContainText('Could not load the check.');
    await expect(health).toContainText('dependencies missing');
    await page.keyboard.press('Escape');
    await expect(health).toHaveCount(0);
    await page.waitForTimeout(35_000);
    await shot(page, '6-status-offline');
    await expect(status).toContainText('The last reading failed.');
    for (const text of ['Pick the rollout order', '262K', 'fixture ledger line two']) await expect(status).toContainText(text);
    await context.setOffline(false);
  } finally {
    await app?.stop();
    sb.remove();
  }
});

test('phone alert for a new gate: dismiss leaves it pending, following it opens Agents', async ({ page }) => {
  test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
  const sb = makeSandbox('test-v21-110g');
  let app;
  try {
    seed(sb);
    app = await editableFlow(sb);
    await page.goto(app.base + '/m');
    await expect(page.getByTestId('fleet-sessions')).toBeVisible({ timeout: 30_000 });
    const open = (n) => app.openGate({ flowId: 'f' + n, stepId: 'design_gate', artifact: 'design.md', summary: 'Acceptance gate ' + n, fromPhase: 'design', toPhase: 'plan' });
    await open(1);
    const bar = page.getByTestId('mobile-alert-bar');
    await expect(bar).toBeVisible({ timeout: 20_000 });
    await shot(page, '7-alert');
    console.log('ALERT ' + await bar.innerText());
    const pending = () => gates(sb).filter(g => g.status === 'pending').length;
    await expect.poll(pending).toBe(1);
    await bar.getByRole('button').last().tap();
    await expect(bar).toHaveCount(0);
    await page.waitForTimeout(1000);
    expect(pending()).toBe(1);
    await open(2);
    await expect(bar).toBeVisible({ timeout: 20_000 });
    console.log('ALERT2 ' + await bar.innerText());
    await bar.getByText(/gate|approval|review/i).first().tap();
    await page.waitForTimeout(1000);
    await shot(page, '8-followed');
    console.log('FOLLOWED tab=' + await page.getByTestId('mobile-main').getAttribute('data-tab') + ' url=' + new URL(page.url()).pathname);
    await expect(page.getByTestId('mobile-main')).toHaveAttribute('data-tab', 'agents');
    await expect(page.getByTestId('mobile-main')).toContainText('Acceptance gate 2');
    expect(pending()).toBe(2);
  } finally {
    await app?.stop();
    sb.remove();
  }
});

test('the whole of a long owner question can be read on the phone', async ({ page }) => {
  test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
  const sb = makeSandbox('test-v21-110q');
  let app;
  try {
    const queue = seed(sb);
    const text = 'Pick the rollout order for the acceptance unit: ship the export to accountants first, or wait until the currency column is done and ship both together';
    writeFileSync(queue, JSON.stringify({ id: 'q-long', status: 'open', ts: Math.floor(Date.now() / 1000) - 5400, by: 'lane-a-main', text }) + '\n');
    app = await editableFlow(sb);
    await page.goto(app.base + '/m');
    const question = page.getByTestId('fleet-owner').getByText(text);
    await expect(question).toBeVisible({ timeout: 30_000 });
    await shot(page, '9-long-question');
    // Nothing is clipped: neither by the box of the text nor by the width of the page.
    expect(await question.evaluate(e => [e.scrollWidth <= e.clientWidth, e.scrollHeight <= e.clientHeight, e.getBoundingClientRect().right <= innerWidth])).toEqual([true, true, true]);
  } finally {
    await app?.stop();
    sb.remove();
  }
});
