// A checked start as a person meets it, on the packaged page in a real browser (COMP-V21-1). The project, the
// server and the reviewed host are disposable (test/helpers/reviewed-browser-world.js); no launcher or provider is real.
//   COMPOSE_PACKAGED_UI=1 npx playwright test -c e2e/playwright.config.js reviewed-launch   (needs `vite build` first)
// REVIEWED_SHOTS=<folder> keeps a picture of each state at 1280 and 390 wide.
import path from 'node:path';
import { renameSync } from 'node:fs';
import { planFile, readPlan } from '../lib/work-plan.js';
import { expect, test } from '@playwright/test';
import { evidence } from '../test/helpers/reviewed-result.js';
import { reviewedWorld } from '../test/helpers/reviewed-browser-world.js';

const RECOVER = '/api/roadmap/execution/recover';
const FAILED = 'The original executor did not confirm this request. It stays unresolved. Do not start again.';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'Needs the packaged page: run vite build, then set COMPOSE_PACKAGED_UI=1.');

async function shot(page, target, name) {
  const dir = process.env.REVIEWED_SHOTS;
  if (!dir) return;
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await target.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(dir, `${name}-${width}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function open(page, world) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(world.base + '/?view=roadmap-map');
}

/** The one start, and every check, as the server got them. The picker's start names its request by plan only. */
function expectSent(world, workspace, checks, request) {
  const starts = world.sent.filter((s) => /\/(start|launch)$/.test(s.path));
  expect(starts).toHaveLength(1);
  const recovers = world.sent.filter((s) => s.path === RECOVER);
  expect(recovers).toHaveLength(checks);
  for (const { body } of recovers) expect(body).toStrictEqual({ workspace, request: request ?? starts[0].body.request });
}

async function inspectStart(page, parent, world, name) {
  const button = parent.getByRole('button', { name: 'View start details' });
  const status = page.waitForResponse(r => new URL(r.url()).pathname === '/api/roadmap/execution/status');
  const before = page.url();
  await button.focus();
  await button.press('Enter');
  const response = await status;
  expect(response.request().method()).toBe('GET');
  const { request, receipt } = await response.json();
  expect(request).toBe(world.project.starts()[0].split(' ')[0]);
  const modal = page.getByRole('dialog', { name: 'Original start' });
  await expect(modal).toContainText(request);
  for (const item of ['Version 1', world.project.workflowRevision, 'real-test-run', 'prepare',
    receipt.origin.executorRef.slice(0, 12), receipt.origin.attemptRef.slice(0, 12)]) {
    await expect(modal).toContainText(item);
  }
  await expect(modal.locator('time')).toHaveAttribute('datetime', receipt.origin.admittedAt);
  await expect(modal).not.toContainText('local-provider');
  await expect(modal).not.toContainText('test-runner');
  await page.setViewportSize({ width: 390, height: 740 });
  expect(await modal.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const bounds = await modal.boundingBox();
  expect(bounds.height).toBeLessThan(740 * 0.9);
  expect(Math.abs(bounds.y * 2 + bounds.height - 740)).toBeLessThan(2);
  await shot(page, modal, name);
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(button).toBeFocused();
  expect(page.url()).toBe(before);
}

async function withWorld(run, mode, options) {
  const world = await reviewedWorld(mode, options);
  try { await run(world); } finally { await world.stop(); }
}

test('roadmap: capacity at preview, a lost start, a failed check, then the original worker verified', async ({ page }) => {
  await withWorld(async (world) => {
    await open(page, world);
    const map = page.locator('.rr');
    await map.getByRole('button', { name: 'Work', exact: true }).click();
    await map.getByRole('button', { name: 'Control', exact: true }).click();
    await map.getByPlaceholder('Find a feature').fill('GUIDE');
    await map.getByRole('button', { name: 'app:GUIDE-1 · GUIDE-1' }).click();
    await map.getByRole('button', { name: 'Preview launch' }).click();

    const capacity = map.getByTestId('launch-capacity');
    await expect(capacity).toContainText('1 of 2 places taken. This start asks for 1.');
    await expect(capacity).toContainText('34 quota points left after an expected use of 6. Manual reserve: 25 points.');
    await expect(capacity).toContainText('Work already running can still go past the reserve');
    await shot(page, capacity, 'roadmap-1-preview');

    await map.getByRole('button', { name: 'Approve and launch' }).click();
    const check = map.getByRole('button', { name: 'Check original executor' });
    await expect(check).toBeVisible({ timeout: 30_000 });
    await expect(map).toContainText('Launcher outcome unconfirmed. Do not start again.');
    await shot(page, check, 'roadmap-2-lost');
    // Time passing and reading the receipts again ask the executor nothing and send no start.
    await map.getByRole('button', { name: 'Check receipts' }).click();
    await page.waitForTimeout(3000);
    expectSent(world, 'ws', 0);

    world.allowLookup(false);
    await check.click();
    await expect(map.getByText(FAILED)).toBeVisible();
    await expect(check).toBeEnabled();
    await expect(map.getByRole('button', { name: /give up/i })).toHaveCount(0);
    await shot(page, map.getByText(FAILED), 'roadmap-3-unresolved');
    expectSent(world, 'ws', 1);

    world.allowLookup(true);
    await check.click();
    const verified = map.getByText('Original worker verified for this start.');
    await expect(verified).toBeVisible({ timeout: 30_000 });
    await expect(check).toHaveCount(0);
    await expect(map.getByText(/Plan link pending/)).toHaveCount(0);
    await expect(map).not.toContainText('Check receipts before preparing another start');
    await expect(map).not.toContainText('Check the original request first');
    await expect(map.getByRole('button', { name: 'Preview launch' })).toHaveCount(0);
    await shot(page, verified, 'roadmap-4-verified');
    await inspectStart(page, map, world, 'roadmap-original');
    expectSent(world, 'ws', 2);
    const p = world.project;
    expect(p.starts()).toHaveLength(1);
    const plan = readPlan(p.root, p.plan.planId);
    expect(plan.log.filter(r => r.op === 'link_job')).toHaveLength(1);
    expect(plan.steps.find(s => s.step === p.work).state).toBe('RUNNING');
    const result = evidence(p,'succeeded',plan.log.at(-1).reason.split(' ').at(-1));
    result.write();
    await map.getByRole('button', {name:'Check receipts'}).click();
    const record = map.getByRole('button',{name:'Record job result'});
    await expect(record).toBeVisible();
    expect(readPlan(p.root,p.plan.planId).version).toBe(2);
    await record.click();
    await expect(map).toContainText(/Job succeeded|The job has ended/);
    await expect(record).toHaveCount(0);
    const finished = readPlan(p.root,p.plan.planId);
    expect(finished.version).toBe(3);
    expect(finished.steps.find(s=>s.step===p.work).job.ended_at).toBe(result.result.at);
    expectSent(world,'ws',3);
    expect(p.starts()).toHaveLength(1);
  });
});

test('roadmap: a failed background reading keeps the open start details, marked as earlier', async ({ page }) => {
  await withWorld(async (world) => {
    const receipts = url => url.pathname === '/api/roadmap/execution';
    const toControl = async () => {
      await open(page, world);
      const map = page.locator('.rr');
      await map.getByRole('button', { name: 'Work', exact: true }).click();
      await map.getByRole('button', { name: 'Control', exact: true }).click();
      await map.getByPlaceholder('Find a feature').fill('GUIDE');
      await map.getByRole('button', { name: 'app:GUIDE-1 · GUIDE-1' }).click();
      return map;
    };
    await page.clock.install();
    let map = await toControl();
    await map.getByRole('button', { name: 'Preview launch' }).click();
    await map.getByRole('button', { name: 'Approve and launch' }).click();
    await expect(map.getByText('Original worker verified for this start.')).toBeVisible({ timeout: 30_000 });
    // A fresh page has the receipt from the list only, not from the start made in this tab.
    await page.evaluate(() => sessionStorage.clear());
    map = await toControl();
    const button = map.getByRole('button', { name: 'View start details' });
    const modal = page.getByRole('dialog', { name: 'Original start' });
    const earlier = 'from an earlier reading';
    await button.click();
    await expect(modal).toContainText('real-test-run');
    await expect(modal).not.toContainText(earlier);

    await page.route(receipts, route => route.fulfill({ status: 409, json: { error: 'No current launch reading' } }));
    const failed = page.waitForResponse(r => receipts(new URL(r.url())) && r.status() === 409);
    await page.clock.fastForward('01:05');
    await failed;
    await expect(map).toContainText('Launch queue incomplete or unavailable');
    await shot(page, page.locator('body'), 'stale-1-reading-failed');
    await expect(modal).toContainText('real-test-run');
    await expect(modal).toContainText(earlier);
    await expect(modal.getByRole('button')).toHaveText(['Close']);
    // The receipt behind it says so too, and offers nothing that acts on the earlier reading.
    await expect(map.locator('p.rr-warn').filter({ hasText: earlier })).toHaveCount(1);
    await expect(map.getByRole('button', { name: /Check original executor|Record job result|Stop|does not run/ })).toHaveCount(0);
    await expect(map).not.toContainText('Original worker verified');
    await expect(map).not.toContainText('A new try followed this start.');

    // A later good reading takes the mark away from the dialog that stayed open.
    await page.unroute(receipts);
    // The server dates a reading with the real clock, and the page drops one that looks old or from the future.
    // Set the page back so that the skip to its next look lands just after the real time.
    await page.clock.setSystemTime(Date.now() - 60_000);
    await page.clock.fastForward('01:05');
    await expect(modal).not.toContainText(earlier);
    await expect(modal).toContainText('real-test-run');

    await page.route(receipts, route => route.fulfill({ status: 409, json: { error: 'No current launch reading' } }));
    await page.clock.fastForward('01:05');
    await expect(modal).toContainText(earlier);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    // Once closed, no receipt from the earlier reading stays on the page.
    await expect(button).toHaveCount(0);
    await expect(map.getByRole('button', { name: 'Check receipts' })).toBeFocused();
    await shot(page, page.locator('body'), 'stale-2-closed');

    // A network interruption is different from an explicit refusal. Reopen
    // the original after a successful read, then withdraw access.
    await page.unroute(receipts);
    await page.clock.setSystemTime(Date.now());
    await map.getByRole('button', { name: 'Check receipts' }).click();
    await button.click();
    await expect(modal).toContainText('real-test-run');
    await page.route(receipts, route => route.fulfill({ status: 403, json: { error: 'Access withdrawn' } }));
    const refused = page.waitForResponse(r => receipts(new URL(r.url())) && r.status() === 403);
    await page.clock.fastForward('01:05');
    await refused;
    await expect(modal).toHaveCount(0);
    await expect(button).toHaveCount(0);
    await expect(map).not.toContainText('real-test-run');
    await expect(map.getByRole('button', { name: 'Check receipts' })).toBeFocused();
    expect(world.project.starts()).toHaveLength(1);
    expectSent(world, 'ws', 0);
  }, 'normal');
});

test('filed picker: names with a space or a slash are shown exactly as recorded', async ({ page }) => {
  const names = { run: 'nightly run/7', step: 'prepare  docs/guide' };
  await withWorld(async (world) => {
    world.project.put('names.json', names);
    await open(page, world);
    await page.getByText('⋯', { exact: true }).click();
    await page.getByTestId('launch-popover-toggle').click();
    const picker = page.getByTestId('launch-popover');
    await picker.getByTestId('launch-choose-unit-guide').click();
    await picker.getByTestId('launch-confirm-go').click();
    await picker.getByTestId('launch-result-ok').getByRole('button', { name: 'View start details' }).click();
    const modal = page.getByRole('dialog', { name: 'Original start' });
    await expect(modal.locator('dd').or(modal.getByRole('alert')).first()).toBeVisible();
    await shot(page, modal, 'picker-7-unusual-names');
    // innerText is what is on screen, including both spaces.
    const shown = await modal.locator('dd').allInnerTexts();
    expect(shown.slice(1, 4)).toStrictEqual(['release/2.1 final', names.run, names.step]);
    expect(world.project.starts()).toHaveLength(1);
  }, 'normal', { workflowRevision: 'release/2.1 final' });
});

test('filed picker: a lost start, checked by its original request, keeps a pending plan link in view', async ({ page }) => {
  await withWorld(async (world) => {
    await open(page, world);
    await page.getByText('⋯', { exact: true }).click();
    await page.getByTestId('launch-popover-toggle').click();
    const picker = page.getByTestId('launch-popover');
    await picker.getByTestId('launch-choose-unit-guide').click();
    const capacity = picker.getByTestId('launch-capacity');
    await expect(capacity).toContainText('Manual reserve: 25 points.');
    const request = /Request ([0-9a-f-]{36})/.exec(await picker.getByTestId('launch-confirm').innerText())[1];
    await shot(page, capacity, 'picker-1-preview');

    await picker.getByTestId('launch-confirm-go').click();
    await expect(picker.getByTestId('launch-result-refused')).toContainText('Check the original request', { timeout: 30_000 });
    await picker.getByTestId('launch-back').click();
    const check = picker.getByRole('button', { name: 'Check original executor' });
    await expect(check).toBeVisible({ timeout: 30_000 });
    await shot(page, check, 'picker-2-lost');
    expectSent(world, 'ws', 0, request);

    // Move only the disposable plan while the real recovery service tries to append its verified mark.
    const p = world.project;
    const original = planFile(p.root, p.plan.planId);
    const pending = picker.getByText(/Plan link pending/);
    renameSync(original, original + '.away');
    try {
      const response = page.waitForResponse(r => new URL(r.url()).pathname === RECOVER);
      await check.click();
      expect((await (await response).json()).planLinkPending).toBe(true);
      await expect(pending).toBeVisible({ timeout: 30_000 });
    } finally { renameSync(original + '.away', original); }
    expect(p.starts()).toHaveLength(1);
    expect(readPlan(p.root, p.plan.planId).version).toBe(1);
    await expect(picker.getByText('Original worker verified for this start.')).toBeVisible();
    await expect(check).toHaveCount(0);
    await shot(page, pending, 'picker-3-link-pending');
    await inspectStart(page, picker, world, 'picker-pending-link');
    await expect(pending).toBeVisible();
    expect(readPlan(p.root, p.plan.planId).version).toBe(1);
    expectSent(world, 'ws', 1, request);
    const reconnect = picker.getByRole('button', {name:'Reconnect plan step'});
    await reconnect.click();
    await expect(pending).toHaveCount(0);
    await expect(reconnect).toHaveCount(0);
    const linked = readPlan(p.root, p.plan.planId);
    expect(linked.version).toBe(2);
    expect(linked.log[1].reason).toBe('Verified start ' + request);
    expect(linked.log[1].job.mark).toBeTruthy();
    await expect(picker).toContainText(linked.log[1].job.mark);
    expectSent(world, 'ws', 2, request);
    expect(p.starts()).toHaveLength(1);
  });
});

test('filed picker: a verified response is the worker recorded against this approval', async ({ page }) => {
  await withWorld(async (world) => {
    await open(page, world);
    await page.getByText('⋯', { exact: true }).click();
    await page.getByTestId('launch-popover-toggle').click();
    const picker = page.getByTestId('launch-popover');
    await picker.getByTestId('launch-choose-unit-guide').click();
    const request = /Request ([0-9a-f-]{36})/.exec(await picker.getByTestId('launch-confirm').innerText())[1];
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/launch' && r.request().method() === 'POST');
    await picker.getByTestId('launch-confirm-go').click();
    const result = picker.getByTestId('launch-result-ok');
    await expect(result).toContainText('Original worker verified', { timeout: 30_000 });
    const receipt = await (await response).json();
    const p = world.project;
    const job = readPlan(p.root, p.plan.planId).steps.find(row => row.step === p.work).job;
    expect(receipt.request).toBe(request);
    expect(receipt.job.mark).toBe(job.mark);
    expect(receipt.executionVerified).toBe(true);
    await expect(result).toContainText(job.mark);
    await expect(result).toContainText('does not show its current progress');
    expect(p.starts()).toHaveLength(1);
    expectSent(world, 'ws', 0, request);
    await shot(page, result, 'picker-4-accepted');
    await inspectStart(page, result, world, 'picker-accepted');
    // The next read may have lost access. Do not show the earlier answer.
    const button = result.getByRole('button', { name: 'View start details' });
    const modal = page.getByRole('dialog', { name: 'Original start' });
    const policy = process.env.COMPOSE_ROADMAP_POLICY;
    try {
      process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({ ...p.authority, projects: {} });
      await button.click();
      await expect(modal.getByRole('alert')).toContainText('unavailable');
      await expect(modal).not.toContainText('real-test-run');
    } finally { process.env.COMPOSE_ROADMAP_POLICY = policy; }
    await modal.getByRole('button', { name: 'Read again' }).click();
    await expect(modal).toContainText('real-test-run');
    await modal.getByRole('button', { name: 'Close' }).click();
    await expect(button).toBeFocused();
    // Read again removes the button that holds the focus. Escape must still close the dialog only.
    try {
      process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({ ...p.authority, projects: {} });
      await button.click();
      await expect(modal.getByRole('alert')).toContainText('unavailable');
    } finally { process.env.COMPOSE_ROADMAP_POLICY = policy; }
    await modal.getByRole('button', { name: 'Read again' }).click();
    await expect(modal).toContainText('real-test-run');
    await shot(page, modal, 'picker-5-read-again');
    await page.keyboard.press('Escape');
    await shot(page, page.locator('body'), 'picker-6-after-escape');
    await expect(modal).toHaveCount(0);
    await expect(picker).toBeVisible();
    await expect(result).toBeVisible();
    await expect(button).toBeFocused();
    expectSent(world, 'ws', 0, request);
    expect(p.starts()).toHaveLength(1);
  }, 'normal');
});
