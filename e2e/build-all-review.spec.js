// P78. Every feature already has a real claim. No worker can be started by a regression in the page.
import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeSandbox, startServer, stopAll } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';
import { project, git, put } from '../test/helpers/build-work.js';
import { claimBuildStart } from '../lib/build-start-claim.js';

const names = ['Ingest reviews', 'Calculate totals', 'Export reports', 'Write release notes', 'Archive results', 'Build charts'];
const needs = [[], ['SHOP-1'], ['SHOP-2'], [], [], []];

function record(cwd, n, prerequisites = needs[n - 1]) {
  const code = 'SHOP-' + n;
  put(cwd, 'docs/features/' + code + '/feature.json', JSON.stringify({ code, status: n === 5 ? 'PARKED' : 'PLANNED',
    description: names[n - 1], depends_on: prerequisites }));
}

async function start(sb) {
  if (process.env.COMPOSE_PACKAGED_UI !== '1') return editableFlow(sb);
  const server = await startServer(sb);
  return { base: server.base, stop: () => stopAll(server.child) };
}

async function run(page, width, check, extra = 0, beforePreview = false) {
  const titles = [...names, ...Array.from({ length: extra }, (_, i) => 'Reconcile activity ' + (i + 1))];
  const sb = makeSandbox('test_batch');
  const cleanup = [], sent = [], errors = [], reads = [];
  let ui;
  try {
    sb.ws = project({ after: fn => cleanup.unshift(fn) });
    put(sb.ws, '.compose/compose.json', JSON.stringify({ version: 2, workspaceId: 'test-shop',
      paths: { roadmap: 'ROADMAP.md', features: 'docs/features' }, capabilities: { stratum: false, lifecycle: false, guard: false } }));
    put(sb.ws, 'ROADMAP.md', ['# Roadmap', '', '## Phase 1: Now', '', '| # | Feature | Item | Status |', '|---|---|---|---|',
      ...titles.map((title, i) => '| ' + (i + 1) + ' | SHOP-' + (i + 1) + ' | ' + title + ' | ' + (i === 4 ? 'PARKED' : 'PLANNED') + ' |'), ''].join('\n'));
    for (let n = 1; n <= titles.length; n++) record(sb.ws, n);
    // This mark predates the CLI preview and the page's confirmed selection.
    if (beforePreview) {
      const path = join(sb.ws, 'ROADMAP.md');
      put(sb.ws, 'ROADMAP.md', readFileSync(path, 'utf8').replace('Build charts | PLANNED', 'Build charts | PARKED'));
    }
    git(sb.ws, 'add', '-A');
    git(sb.ws, 'commit', '-qm', 'Review shop changes');
    const cli = execFileSync(process.execPath, [fileURLToPath(new URL('../bin/compose.js', import.meta.url)), 'build', '--all', '--dry-run'],
      { cwd: sb.ws, encoding: 'utf8', env: { ...process.env, HOME: sb.home }, stdio: ['ignore', 'pipe', 'pipe'] });
    const ordered = [...cli.matchAll(/^\s*\d+\. (SHOP-\d+)/gm)].map(m => m[1]);
    expect(ordered).toHaveLength(titles.length - (beforePreview ? 2 : 1));
    if (beforePreview) expect(ordered).not.toContain('SHOP-6');
    for (let n = 1; n <= titles.length; n++) cleanup.unshift(claimBuildStart(sb.ws, 'SHOP-' + n, 'feature'));
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => {
      const url = new URL(r.url());
      if (url.pathname === '/api/build/start' && r.method() === 'POST') sent.push(r.postDataJSON());
      if (url.pathname === '/api/build/start-status') reads.push(url.searchParams.get('request'));
    });
    ui = await start(sb);
    await page.setViewportSize({ width, height: width > 600 ? 820 : 740 });
    page.setDefaultTimeout(12000);
    await page.goto(ui.base + '/?view=build-history');
    const show = async () => {
      const menu = page.locator('[data-testid=header-overflow-trigger]:visible').first();
      await menu.waitFor({ timeout: 30000 });
      if (await menu.getAttribute('aria-expanded') !== 'true') await menu.click();
      const trigger = page.getByTestId('build-all-gsd-trigger');
      if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
      const read = page.waitForResponse(r => r.url().includes('/api/build/all-check'));
      await page.getByTestId('build-all-submit').click();
      const plan = await (await read).json();
      expect(plan.order.map(row => row.code)).toEqual(ordered);
      if (extra) await expect(page.getByTestId('build-all-list')).toContainText('SHOP-1');
      else await expect(page.getByTestId('build-all-list')).toContainText('SHOP-5: parked');
      return plan;
    };
    await check({ cwd: sb.ws, sent, reads, show });
    expect(errors).toEqual([]);
    expect(existsSync(join(sb.ws, '.compose/data/build-work')) && readdirSync(join(sb.ws, '.compose/data/build-work')).length > 0).toBe(false);
  } finally {
    ui?.stop();
    try { for (const release of cleanup) release(); } finally { sb.remove(); }
  }
}

const box = (page, n) => page.getByRole('checkbox', { name: 'Include SHOP-' + n, exact: true });
const confirm = page => page.getByTestId('dialog-confirm');

test('P78 phone selection uses the CLI order and never adds unchosen prerequisites', async ({ page }, info) => {
  await run(page, 390, async ({ sent, show }) => {
    await show();
    await page.screenshot({ path: info.outputPath('phone.png') });
    await expect(box(page, 1)).toBeChecked();
    await box(page, 1).focus();
    await page.keyboard.press('Space');
    for (const n of [2, 3]) {
      await expect(box(page, n)).toBeDisabled();
      await expect(box(page, n)).not.toBeChecked();
    }
    await expect(confirm(page)).toHaveText('Build 2 features');
    await expect(page.getByTestId('build-all-list')).toContainText('Needs SHOP-1');
    const explanation = page.getByText('2 items left out because they need SHOP-1.');
    await expect(explanation).toBeVisible();
    await explanation.click();
    const affected = page.getByRole('list', { name: 'Features left out by this selection' });
    await expect(affected.getByRole('listitem')).toHaveText(['SHOP-2 needs SHOP-1', 'SHOP-3 needs SHOP-2']);
    await page.screenshot({ path: info.outputPath('held.png') });
    await box(page, 1).check();
    await expect(explanation).toHaveCount(0);
    await expect(box(page, 2)).toBeEnabled();
    await expect(box(page, 2)).not.toBeChecked();
    await expect(box(page, 3)).not.toBeChecked();
    await expect(confirm(page)).toHaveText('Build 3 features');
    await page.getByRole('button', { name: 'Clear selection' }).click();
    await expect(confirm(page)).toBeDisabled();
    await box(page, 4).check();
    await expect(confirm(page)).toHaveText('Build 1 feature');
    await expect(box(page, 3)).not.toBeChecked();
    const size = await confirm(page).boundingBox();
    expect(size.y + size.height).toBeLessThanOrEqual(740);
    await page.getByTestId('dialog-cancel').click();
    expect(sent).toEqual([]);
    await show();
    await expect(box(page, 1)).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(confirm(page)).toHaveCount(0);
    expect(sent).toEqual([]);
  });
});

test('P78 lose the real reply after a dependency edit, recover every selected outcome without a second start', async ({ page }, info) => {
  await run(page, 1280, async ({ cwd, sent, reads, show }) => {
    const plan = await show();
    await box(page, 6).uncheck();
    const reviewed = plan.order.filter(row => row.code !== 'SHOP-6');
    await page.screenshot({ path: info.outputPath('selected.png') });
    record(cwd, 1, ['SHOP-5']);
    // The normal desktop browser sends the real request. Consume its body once before the UI can read it.
    const reply = page.waitForResponse(r => new URL(r.url()).pathname === '/api/build/start' && r.request().method() === 'POST');
    await page.evaluate(() => {
      const fetch = window.fetch;
      window.fetch = async function (...args) {
        const response = await fetch.apply(this, args);
        if (new URL(response.url).pathname === '/api/build/start') {
          window.fetch = fetch;
          await response.arrayBuffer();
        }
        return response;
      };
    });
    await confirm(page).click();
    const response = await reply;
    expect(response.status()).toBe(200);
    const delivered = await response.json();
    const result = page.getByRole('region', { name: 'Earlier starts' }).first();
    await expect(result).toContainText('4 skipped', { timeout: 25000 });
    expect(sent).toHaveLength(1);
    expect(sent[0].features).toEqual(reviewed.map(row => row.code));
    expect(sent[0].revisions).toEqual(reviewed.map(row => row.sourceRevision));
    expect(delivered.busy).toEqual(['SHOP-4']);
    expect(delivered.built).toEqual([]);
    expect(delivered.request).toBe(sent[0].request);
    expect(reads).toContain(delivered.request);
    const outcomes = result.getByRole('list', { name: 'Batch results' });
    await expect(outcomes.getByRole('listitem')).toHaveCount(4);
    await expect(outcomes).toContainText(/SHOP-1.*SHOP-5.*parked/);
    await expect(outcomes).toContainText(/SHOP-2.*SHOP-1/);
    await expect(outcomes).toContainText(/SHOP-3.*SHOP-2/);
    await expect(outcomes).toContainText(/SHOP-4.*already being built/);
    await expect(outcomes).not.toContainText('SHOP-6');
    await page.screenshot({ path: info.outputPath('recovered.png') });
    const count = reads.length;
    await page.reload();
    await expect(outcomes.getByRole('listitem')).toHaveCount(4);
    expect(reads.slice(count)).toContain(delivered.request);
    expect(new Set(reads)).toEqual(new Set([delivered.request]));
    expect(sent).toHaveLength(1);
    await result.getByRole('button', { name: 'Dismiss' }).click();
    await expect(outcomes).toHaveCount(0);
  });
});

test('P78 a first lookup ahead of the POST keeps the original batch pending', async ({ page }) => {
  await run(page, 390, async ({ sent, reads, show }) => {
    await show();
    await page.evaluate(() => {
      const fetch = window.fetch;
      window.fetch = async function (...args) {
        const url = new URL(args[0]?.url ?? args[0], location.href);
        if (url.pathname !== '/api/build/start') return fetch.apply(this, args);
        window.fetch = fetch;
        // Keep the original browser request in transit. Its first status check reaches the real server first.
        window.sendDelayedBatch = () => fetch.apply(this, args).then(r => r.status);
        throw new TypeError('The reply was lost.');
      };
    });
    await confirm(page).click();
    const entry = page.getByRole('region', { name: 'Earlier starts' }).first();
    await expect(entry).toContainText('No batch receipt yet.');
    await expect(entry.getByRole('status').first()).toContainText(/Check request details.*Stop checking this request.*leaves the build alone/);
    expect(sent).toEqual([]);
    expect(reads.length).toBeGreaterThan(0);
    await page.getByTestId('header-overflow-trigger').click();
    await page.getByTestId('build-all-gsd-trigger').click();
    await expect(page.getByTestId('build-all-submit')).toBeDisabled();
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => window.sendDelayedBatch())).toBe(200);
    await expect(entry).toContainText('5 skipped', { timeout: 15000 });
    expect(sent).toHaveLength(1);
    expect(new Set(reads)).toEqual(new Set([sent[0].request]));
  });
});

test('P78 a large review at 320px keeps the selected work when searching beyond the first page', async ({ page }, info) => {
  await run(page, 320, async ({ sent, show }) => {
    await show();
    const panel = page.getByTestId('batch-review');
    await expect(panel.getByRole('checkbox')).toHaveCount(50);
    await expect(confirm(page)).toHaveText('Build 65 features');
    await panel.getByRole('button', { name: 'Clear selection' }).click();
    const search = panel.getByRole('searchbox');
    await search.fill('SHOP-66');
    await box(page, 66).check();
    await search.fill('parked');
    await expect(panel).toContainText('SHOP-5: parked');
    await expect(confirm(page)).toHaveText('Build 1 feature');
    await search.clear();
    await panel.getByRole('button', { name: 'Show 16 more of 66' }).click();
    await expect(box(page, 66)).toBeChecked();
    await expect(panel.getByRole('checkbox', { checked: true })).toHaveCount(1);
    await expect.poll(() => panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await panel.getByRole('button', { name: 'Selected only' }).click();
    await expect(panel.getByRole('checkbox')).toHaveCount(1);
    await expect(box(page, 66)).toBeInViewport();
    await page.screenshot({ path: info.outputPath('large.png') });
    await page.getByTestId('dialog-cancel').click();
    expect(sent).toEqual([]);
  }, 60);
});

test('P78 Select matches replaces the batch with eligible search results across all pages', async ({ page }) => {
  await run(page, 320, async ({ sent, show }) => {
    const plan = await show();
    const panel = page.getByTestId('batch-review');
    const search = panel.getByRole('searchbox');
    const select = panel.getByRole('button', { name: 'Select matches' });
    await box(page, 1).uncheck();
    await expect(panel).toContainText('2 items left out because they need SHOP-1.');
    await search.fill('parked');
    await expect(select).toBeDisabled();
    await expect(confirm(page)).toHaveText('Build 62 features');
    await search.fill('Export reports');
    await select.click();
    await expect(panel).toContainText('1 item left out because it needs SHOP-2.');
    await expect(confirm(page)).toBeDisabled();
    await search.fill('Reconcile activity');
    await select.click();
    await expect(panel.getByRole('checkbox', { checked: true })).toHaveCount(50);
    await expect(confirm(page)).toHaveText('Build 60 features');
    await search.fill('Reconcile activity 12');
    await expect(confirm(page)).toHaveText('Build 60 features');
    await select.click();
    await expect(confirm(page)).toHaveText('Build 1 feature');
    await expect(box(page, 18)).toBeChecked();
    await expect.poll(() => panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/build/start' && r.request().method() === 'POST');
    await confirm(page).click();
    expect((await response).status()).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].features).toEqual(['SHOP-18']);
    expect(sent[0].revisions).toEqual([plan.order.find(row => row.code === 'SHOP-18').sourceRevision]);
  }, 60);
});

test('P78 a manual hold after selection survives confirmation and the same receipt on reload', async ({ page }) => {
  await run(page, 390, async ({ cwd, sent, reads, show }) => {
    const plan = await show();
    await box(page, 6).uncheck();
    const selection = plan.order.filter(item => item.code !== 'SHOP-6');
    const original = readFileSync(join(cwd, 'ROADMAP.md'), 'utf8');
    const edited = original.replace('Write release notes | PLANNED', 'Write release notes | PARKED');
    expect(edited).not.toEqual(original);
    put(cwd, 'ROADMAP.md', edited);
    const reply = page.waitForResponse(r => new URL(r.url()).pathname === '/api/build/start' && r.request().method() === 'POST');
    await confirm(page).click();
    const delivered = await (await reply).json();
    expect(delivered.request).toBe(sent[0].request);
    expect(sent[0].features).toEqual(selection.map(item => item.code));
    expect(sent[0].revisions).toEqual(selection.map(item => item.sourceRevision));
    expect(delivered.startResult.skippedReasons['SHOP-4']).toMatch(/parked/i);
    const results = page.getByRole('region', { name: 'Earlier starts' }).first().getByRole('list', { name: 'Batch results' });
    const held = results.getByRole('listitem').filter({ hasText: 'SHOP-4' });
    await expect(held).toContainText(/SHOP-4.*parked/i);
    await expect(results).not.toContainText('SHOP-6');
    await page.reload();
    await expect(held).toContainText(/SHOP-4.*parked/i, { timeout: 25000 });
    await expect(results).not.toContainText('SHOP-6');
    expect(new Set(reads)).toEqual(new Set([delivered.request]));
    expect(sent).toHaveLength(1);
    expect(readFileSync(join(cwd, 'ROADMAP.md'), 'utf8')).toBe(edited);
  });
});

test('P78 a hold before preview stays outside the count and its file-only warning survives reload', async ({ page }, info) => {
  await run(page, 320, async ({ cwd, sent, reads, show }) => {
    const plan = await show();
    // Both independent roots precede the two dependent exports.
    expect(plan.order.map(item => item.code)).toEqual(['SHOP-1', 'SHOP-4', 'SHOP-2', 'SHOP-3']);
    await expect(page.getByTestId('build-all-list')).toContainText('SHOP-6: parked');
    await expect(box(page, 6)).toHaveCount(0);
    await expect(confirm(page)).toHaveText('Build 4 features');
    const text = readFileSync(join(cwd, 'ROADMAP.md'), 'utf8');
    const reply = page.waitForResponse(r => new URL(r.url()).pathname === '/api/build/start' && r.request().method() === 'POST');
    await confirm(page).press('Enter');
    const delivered = await (await reply).json();
    expect(sent).toHaveLength(1);
    expect(sent[0].features).toEqual(plan.order.map(item => item.code));
    expect(delivered.startResult.skipped).toHaveLength(4);
    expect(Object.keys(delivered.startResult.fileHolds)).toEqual(['SHOP-6']);
    const area = page.getByRole('region', { name: 'Earlier starts' }).first();
    const notes = area.getByRole('list', { name: 'File-only holds' });
    const results = area.getByRole('list', { name: 'Batch results' });
    const verify = async () => {
      await expect(area).toContainText('4 skipped', { timeout: 25000 });
      await expect(notes.getByRole('listitem')).toHaveCount(1);
      await expect(notes).toContainText('PARKED in the table');
      await expect(notes).toContainText('compose roadmap set-status SHOP-6 PARKED');
      await expect(results.getByRole('listitem')).toHaveCount(4);
      await expect(results).not.toContainText('SHOP-6');
      await expect(area.getByRole('button', { name: 'Dismiss', exact: true })).toBeEnabled();
      expect(await notes.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    };
    await verify();
    await page.reload();
    await verify();
    await notes.focus();
    await page.screenshot({ path: info.outputPath('file-only.png') });
    expect(new Set(reads)).toEqual(new Set([delivered.request]));
    expect(sent).toHaveLength(1);
    expect(readFileSync(join(cwd, 'ROADMAP.md'), 'utf8')).toBe(text);
    expect(JSON.parse(readFileSync(join(cwd, 'docs/features/SHOP-6/feature.json'), 'utf8')).status).toBe('PLANNED');
  }, 0, true);
});
