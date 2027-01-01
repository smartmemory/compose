// P76/P77. No agent. Two independent private Git copies, a disposable project and a real restart.
import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, stopAll } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';
import { testedProject, fixtureWork, git, put, read } from '../test/helpers/build-work.js';
import { checkpoint, readWork } from '../lib/build-work/record.js';
import { sealWork } from '../lib/build-work/seal.js';
import { claimBuildStart } from '../lib/build-start-claim.js';
import { VisionStore } from '../server/vision-store.js';
import { readWorkContents } from '../server/build-work-read.js';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const action = (page, work, name) => button(page.locator('[data-work="' + work.id + '"]'), name + work.code);

async function start(sb) {
  if (process.env.COMPOSE_PACKAGED_UI !== '1') return editableFlow(sb);
  const server = await startServer(sb, new Set());
  return { base: server.base, stop: () => stopAll(server.child) };
}

async function exercise(page, width, check) {
  const sb = makeSandbox('test-saved-build');
  const cleanup = [], previous = process.env.HOME;
  const t = { after: fn => cleanup.unshift(fn) };
  const errors = [], posts = [];
  let app;
  try {
    process.env.HOME = sb.home;
    sb.ws = testedProject(t);
    put(sb.ws, '.compose/compose.json', JSON.stringify({ workspaceId: 'test-saved', version: 2,
      capabilities: { guard: false, lifecycle: false, stratum: false } }));
    const store = new VisionStore(join(sb.ws, '.compose/data'));
    const item = store.createItem({ type: 'feature', title: 'Display the total', featureCode: 'SHOP-1', status: 'in_progress' });
    const saved = fixtureWork(t, sb.ws, 'SHOP-1');
    const other = fixtureWork(t, sb.ws, 'SHOP-2');
    put(saved.root, 'app/first', 'saved by build\n');
    sealWork(saved);
    checkpoint(saved, 'retained', { status: 'complete',
      ready: { description: 'Display the total', itemId: item.id, testsAttested: 'no-signal', tracksRecord: false } });
    put(other.root, 'draft', 'keep this too');
    checkpoint(other, 'retained', { status: 'failed' });
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().includes('/api/build/')) posts.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
    });
    await page.setViewportSize({ width, height: 844 });
    async function restart() {
      app?.stop();
      app = await start(sb);
      await page.goto(app.base + '/?view=build-history');
      await expect(page.getByTestId('build-folders')).toBeVisible({ timeout: 25000 });
    }
    await restart();
    await check({ root: sb.ws, saved, other, posts, restart, dialog: page.getByRole('dialog') });
    expect(errors).toEqual([]);
  } finally {
    app?.stop();
    try { for (const fn of cleanup) fn(); } finally {
      if (previous === undefined) delete process.env.HOME;
      else process.env.HOME = previous;
      sb.remove();
    }
  }
}

async function snapshot(page, dialog, info, file) {
  await expect(button(dialog, 'Cancel')).toBeFocused();
  await expect.poll(() => dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath(file + '.png') });
}

test('P76 review both revisions, refuse a changed destination and recover the merged receipt', async ({ page }, info) => {
  await exercise(page, 1280, async ({ root, saved, other, posts, restart, dialog }) => {
    const review = action(page, saved, 'Review merge of ');
    await review.click();
    await expect(dialog).toContainText(saved.seal.commit.slice(0, 7));
    await expect(dialog).toContainText(saved.base.slice(0, 7));
    await expect(dialog).toContainText('app/first');
    await snapshot(page, dialog, info, 'before');
    const { copyRevision } = readWorkContents(root, saved.id);
    put(root, 'other', 'new destination\n');
    git(root, 'add', 'other');
    git(root, 'commit', '-qm', 'Independent change');
    const tip = git(root, 'rev-parse', 'HEAD');
    await button(dialog, 'Merge reviewed copy').click();
    await expect(dialog.getByRole('alert')).toContainText(/destination changed/i);
    await expect(button(dialog, 'Merge reviewed copy')).toHaveCount(0);
    expect(read(root, 'app/first')).toBe('base\n');
    expect(existsSync(saved.root)).toBe(true);
    await button(dialog, 'Close').click();
    await expect(review).toBeFocused();
    await review.click();
    await expect(dialog).toContainText(tip.slice(0, 7));
    await expect(dialog).toContainText('other');
    await snapshot(page, dialog, info, 'recheck');
    await button(dialog, 'Merge reviewed copy').click();
    await expect(page.getByTestId('build-folders-said')).toContainText(/SHOP-1 is merged/, { timeout: 30000 });
    const receipt = readWork(root, saved.id);
    expect(receipt.delivery.commit).toBe(git(root, 'rev-parse', 'HEAD'));
    expect(read(root, 'other')).toBe('new destination\n');
    expect(read(root, 'app/first')).toBe('saved by build\n');
    expect(receipt.delivery.testDecision).toBe('passed');
    expect(receipt.completion.held).toBe(false);
    expect(receipt.phase).toBe('removed');
    expect(existsSync(saved.root)).toBe(false);
    await restart();
    await expect(review).toHaveCount(0);
    await expect(action(page, other, 'Discard the build of ')).toBeVisible();
    expect(readWork(root, saved.id).delivery).toEqual(receipt.delivery);
    const restored = new VisionStore(join(root, '.compose/data'), { readOnly: true });
    expect(restored.items.get(saved.ready.itemId).status).toBe('complete');
    expect(read(other.root, 'draft')).toBe('keep this too');
    expect(posts).toEqual([saved.base, tip].map(destination => ({
      path: '/api/build/work/' + saved.id + '/integrate',
      body: { expected: { phase: saved.phase, updatedAt: saved.updatedAt, copyRevision, destination } },
    })));
  });
});

test('P77 cancel, preserve a later edit, then discard only the inspected copy', async ({ page }, info) => {
  await exercise(page, 390, async ({ root, saved, other, posts, restart, dialog }) => {
    const discard = action(page, other, 'Discard the build of ');
    await discard.click();
    await expect(dialog).toContainText('draft');
    await snapshot(page, dialog, info, 'discard');
    await button(dialog, 'Cancel').click();
    await expect(discard).toBeFocused();
    expect(read(other.root, 'draft')).toBe('keep this too');
    expect(posts).toEqual([]);
    await discard.click();
    await expect(button(dialog, 'Discard the work')).toBeEnabled();
    const first = readWorkContents(root, other.id).copyRevision;
    put(other.root, 'draft', 'more to keep!');
    await button(dialog, 'Discard the work').click();
    await expect(dialog.getByRole('alert')).toContainText(/copy changed/i);
    expect(read(other.root, 'draft')).toBe('more to keep!');
    await button(dialog, 'Close').click();
    await discard.click();
    await expect(dialog).toContainText('draft');
    const last = readWorkContents(root, other.id).copyRevision;
    expect(last).not.toBe(first);
    const release = claimBuildStart(root, other.code, 'feature');
    try {
      const refusal = page.waitForResponse(r => r.url().endsWith('/' + other.id + '/discard') && r.request().method() === 'POST');
      await button(dialog, 'Discard the work').click();
      expect((await refusal).status()).toBe(409);
      await expect(dialog.getByRole('alert')).toContainText(/already running/i);
      expect(read(other.root, 'draft')).toBe('more to keep!');
      expect(readWork(root, other.id).discarded).toBeFalsy();
    } finally { release(); }
    await button(dialog, 'Close').click();
    await page.reload();
    await discard.click();
    await expect(dialog).toContainText('draft');
    await button(dialog, 'Discard the work').click();
    await expect(page.getByTestId('build-folders-said')).toContainText(/SHOP-2 is deleted/);
    const receipt = readWork(root, other.id);
    expect(receipt.discarded.at).toBeTruthy();
    expect(existsSync(other.root)).toBe(false);
    await restart();
    await expect(discard).toHaveCount(0);
    await expect(action(page, saved, 'Review merge of ')).toBeVisible();
    expect(readWork(root, other.id).discarded).toEqual(receipt.discarded);
    expect(read(saved.root, 'app/first')).toBe('saved by build\n');
    expect(read(root, 'app/first')).toBe('base\n');
    expect(posts).toEqual([first, last, last].map(copyRevision => ({
      path: '/api/build/work/' + other.id + '/discard',
      body: { confirm: other.id, expected: { phase: other.phase, updatedAt: other.updatedAt, copyRevision } },
    })));
  });
});

test('P76 stop only the current test slot wait inside review and keep the saved work', async ({ page }, info) => {
  await exercise(page, 320, async ({ root, saved, other, posts, restart, dialog }) => {
    // The limiter belongs to this sandbox HOME. Keep its only slot occupied for the whole check.
    const home = process.env.HOME;
    const slots = join(home, 'test-slots');
    put(slots, 'slot-1/holder', String(process.pid));
    const command = [process.execPath, join(process.cwd(), 'test/fixtures/made-up-limiter.mjs'), slots, '1', '--'];
    put(home, '.compose/settings/test-slot.json', JSON.stringify({ command, waitMinutes: 1 }));
    // The Git helper isolates tests from the user's limiter. Select our isolated file for this server.
    const previous = process.env.COMPOSE_TEST_SLOT_FILE;
    try {
      process.env.COMPOSE_TEST_SLOT_FILE = join(home, '.compose/settings/test-slot.json');
      await restart();
    } finally {
      if (previous === undefined) delete process.env.COMPOSE_TEST_SLOT_FILE;
      else process.env.COMPOSE_TEST_SLOT_FILE = previous;
    }
    await action(page, saved, 'Review merge of ').click();
    await button(dialog, 'Merge reviewed copy').click();
    const stop = button(dialog, 'Stop waiting');
    await expect(stop).toBeVisible({ timeout: 25000 });
    await expect(dialog).toContainText('Waits for a test slot');
    await expect(button(dialog, 'Cancel')).toBeDisabled();
    const wait = readWork(root, saved.id).testSlot.waitingSince;
    await page.screenshot({ path: info.outputPath('waiting.png') });
    await stop.click();
    await expect(dialog.getByRole('alert')).toContainText('You stopped the wait for a test slot');
    expect(posts.map(({ path }) => path.split('/').pop())).toEqual(['integrate', 'stop-waiting']);
    expect(posts[1].body.waitingSince).toBe(wait);
    expect(read(slots, 'log')).toMatch(/^waits \d+\n$/);
    expect(git(root, 'rev-parse', 'HEAD')).toBe(saved.base);
    expect(read(saved.root, 'app/first')).toBe('saved by build\n');
    expect(read(other.root, 'draft')).toBe('keep this too');
    await button(dialog, 'Close').click();
    await restart();
    await expect(action(page, saved, 'Review merge of ')).toBeEnabled();
    expect(readWork(root, saved.id).delivery).toBeFalsy();
    expect(posts).toHaveLength(2);
  });
});
