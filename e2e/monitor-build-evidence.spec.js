// The workflow and the archived build can have unrelated identities.
// These visits read the local service without previewing, starting or retrying a job.
import { test, expect } from '@playwright/test';
import { appendFileSync, readFileSync, writeFileSync, renameSync, mkdirSync, rmdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { project, date, format, makeRun } from './decision-project.mjs';
import { appendBuildHistory } from '../lib/build-history.js';

const when = n => new Date(Date.UTC(2026, 2, 10, 8, n)).toISOString();
const attempt = (featureCode, n, id, failureReason) => ({
  featureCode, flowId: null, mode: 'feature', status: 'failed', startedAt: when(n), completedAt: when(n + 5),
  durationMs: 300000, steps: [{ id: 'open_file', status: 'done' }, { id, status: 'failed' }], failureReason,
});

function sample({ add, ws }) {
  add(date);
  add(format);
  const root = join(ws, '.compose/data');
  appendBuildHistory(root, attempt('TEST-ACCOUNTS', 1, 'package', 'The destination is full.'));
  appendBuildHistory(root, { ...attempt('TEST-ACCOUNTS', 11, 'check_rows', 'Expected 750 rows. Found 746.'),
    retryOf: { completedAt: when(6), flowId: null } });
  appendBuildHistory(root, attempt('TEST-MOVIE', 21, 'render', 'The sound file is missing.'));
  appendBuildHistory(root, { featureCode: 'TEST-REVIEW', status: 'complete', completionHeld: true,
    completedAt: when(28), flowId: 'other-try' });
}

function requests(page) {
  const writes = [], reads = [], faults = [];
  page.on('pageerror', err => faults.push(err.message));
  page.on('request', req => {
    const { pathname, search } = new URL(req.url());
    if (pathname === '/api/builds' && search) reads.push({ search, workspace: req.headers()['x-compose-workspace-id'] });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method()) && /build|dispatch|owner-answer|retry|approval|launch/.test(pathname)) {
      writes.push(pathname);
    }
  });
  return { writes, reads, faults };
}

test('a held step leads to independent workspace builds without assigning a failure by name or retrying', async ({ page }, info) => {
  const { writes, reads, faults } = requests(page);
  await project(page, async ({ drawer, ws, queue, run }) => {
    const start = page.url();
    const files = [queue, run, join(ws, '.compose/data/build-history.jsonl')];
    const before = files.map(file => readFileSync(file));
    await expect(drawer).toContainText('Workflow step · Attempt 2');
    await expect(drawer).toContainText('step failed in the Stratum run');
    await expect(drawer).not.toContainText('Expected 750');
    const open = drawer.getByRole('button', { name: 'Find a build' });
    await expect(open).toBeInViewport();
    expect(reads).toEqual([]);
    await open.press('Enter');
    await expect(drawer).toHaveAccessibleName('Workspace builds');
    const search = drawer.getByRole('searchbox', { name: 'Find a build' });
    await expect(search).toBeFocused();
    await expect(drawer).toContainText('needs review');
    await expect(drawer).toContainText('TEST-MOVIE');
    await search.fill('accounts');
    const rows = drawer.getByRole('article');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText('check_rows');
    await expect(rows.first()).toContainText('Expected 750 rows. Found 746.');
    await expect(rows.first()).not.toContainText('The destination is full.');
    await expect(rows.last()).toContainText('package');
    await expect(rows.last()).toContainText('The destination is full.');
    await expect(drawer).not.toContainText('The sound file is missing.');
    expect(reads).toHaveLength(1);
    expect(reads[0].workspace).toBe('ws');
    await rows.first().getByText('Attempt details').click();
    await expect(rows.first().getByText('open_file')).toBeVisible();
    await expect(rows.first()).toContainText('No run ID recorded');
    await expect(drawer.getByRole('button', { name: /retry|start|resume/i })).toHaveCount(0);
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 840 });
      expect(await drawer.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      await page.screenshot({ path: info.outputPath('build-' + width + '.png'), animations: 'disabled' });
    }
    await search.fill('render');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('TEST-MOVIE');
    await expect(rows.first()).toContainText('The sound file is missing.');
    await drawer.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(open).toBeFocused();
    await expect(drawer).toContainText('Workflow step · Attempt 2');
    await expect(drawer).toContainText('Which cutoff date?');
    await expect(page).toHaveURL(start);
    expect(files.map(file => readFileSync(file))).toEqual(before);
    expect(writes).toEqual([]);
    expect(faults).toEqual([]);
  }, { prepare: sample });
});

test('an exact feature lookup can reach past the latest page and reports partial and unreadable history', async ({ page }) => {
  const { writes, reads, faults } = requests(page);
  const prepare = fields => {
    sample(fields);
    const root = join(fields.ws, '.compose/data');
    for (let i = 0; i < 55; i++) appendBuildHistory(root, {
      featureCode: 'TEST-BATCH-' + i, mode: 'feature', status: 'complete', completedAt: when(30 + i),
    });
    appendFileSync(join(root, 'build-history.jsonl'), '{broken\n');
  };
  await project(page, async ({ drawer, ws }) => {
    await drawer.getByRole('button', { name: 'Find a build' }).click();
    await expect(drawer).toContainText('One stored build is damaged');
    await expect(drawer).toContainText('50 of the latest 50');
    await expect(drawer.getByRole('article')).toHaveCount(6);
    await drawer.getByRole('button', { name: 'Show 6 more' }).click();
    await expect(drawer.getByRole('article')).toHaveCount(12);
    await drawer.getByRole('searchbox').fill('TEST-ACCOUNTS');
    await expect(drawer).toContainText('No match in this reading');
    await drawer.getByRole('button', { name: /Search history for exact feature ID/ }).click();
    await expect(drawer.getByRole('article')).toHaveCount(2);
    await expect(drawer).toContainText('Expected 750 rows. Found 746.');
    await expect(drawer).not.toContainText('TEST-MOVIE');
    expect(reads.some(request => new URLSearchParams(request.search).get('featureCode') === 'TEST-ACCOUNTS')).toBe(true);
    const history = join(ws, '.compose/data/build-history.jsonl');
    const saved = history + '.test-copy';
    const reload = drawer.getByRole('button', { name: 'Refresh builds' });
    renameSync(history, saved);
    try {
      mkdirSync(history);
      await reload.click();
      await expect(drawer.getByRole('alert')).toContainText('Build history could not be read');
      await expect(drawer).not.toContainText('No builds recorded');
      await expect(drawer.getByRole('article')).toHaveCount(0);
      rmdirSync(history);
      await reload.click();
      await expect(drawer).toContainText('No recorded builds for this ID');
    } finally {
      if (existsSync(history)) rmdirSync(history);
      renameSync(saved, history);
    }
    await reload.click();
    await expect(drawer.getByRole('article')).toHaveCount(2);
    await drawer.getByRole('button', { name: /Clear feature/ }).click();
    await expect(drawer).toContainText('TEST-BATCH-54');
    await expect(drawer).not.toContainText('Expected 750');
    expect(reads.every(request => request.workspace === 'ws')).toBe(true);
    expect(writes).toEqual([]);
    expect(faults).toEqual([]);
  }, { prepare });
});

test('a new workflow attempt during inspection cannot replace the task beneath build history', async ({ page }) => {
  const { writes, faults } = requests(page);
  await project(page, async ({ drawer, run }) => {
    await drawer.getByRole('button', { name: 'Find a build' }).click();
    await expect(drawer).toHaveAccessibleName('Workspace builds');
    await expect(drawer.getByRole('article')).toHaveCount(4);
    const next = JSON.stringify(makeRun(3));
    writeFileSync(run, next);
    // Wait for the application's own background read to see the new attempt.
    const waiting = page.getByRole('region', { name: 'Tasks waiting on a decision', includeHidden: true });
    await expect(waiting).toContainText('Attempt 3', { timeout: 45000 });
    await drawer.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(drawer).toContainText('This step or attempt is no longer in the current reading');
    await expect(drawer).not.toContainText('Attempt 3');
    await expect(drawer.getByRole('button', { name: /Which format/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await waiting.getByRole('button', { name: /View task/ }).click();
    await expect(drawer).toContainText('Workflow step · Attempt 3');
    expect(readFileSync(run, 'utf8')).toBe(next);
    expect(writes).toEqual([]);
    expect(faults).toEqual([]);
  }, { prepare: sample });
});

test('Monitor can find a failed build without opening an unrelated workflow or enabling Wiki', async ({ page }) => {
  const { reads, writes, faults } = requests(page);
  const queries = [];
  page.on('request', req => {
    if (/\/api\/wiki\/(query|note)/.test(req.url())) queries.push(req.url());
  });
  await project(page, async ({ drawer, ws }) => {
    const start = page.url();
    const entry = page.getByRole('button', { name: 'Find a build', exact: true });
    await expect(entry).toBeInViewport({ timeout: 15000 });
    expect(reads).toEqual([]);
    await entry.press('Enter');
    await expect(drawer).toHaveAccessibleName('Workspace builds');
    const lookup = drawer.getByRole('searchbox', { name: 'Find a build' });
    await expect(lookup).toBeFocused();
    await lookup.fill('TEST-SOUND');
    const result = drawer.getByRole('article');
    await expect(result).toHaveCount(1);
    await expect(result).toContainText('See "Audio setup"');
    await result.getByText('Attempt details').click();
    await expect(result.getByRole('button', { name: /wiki/i })).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: 'Back' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(entry).toBeFocused();
    await expect(page).toHaveURL(start);
    expect(reads).toHaveLength(1);
    expect(queries).toEqual([]);
    expect(writes).toEqual([]);
    expect(faults).toEqual([]);
    expect(readFileSync(join(ws, '.compose/data/build-history.jsonl'), 'utf8')).toContain('Audio setup');
  }, { openTask: false, prepare(fields) {
    sample(fields);
    appendBuildHistory(join(fields.ws, '.compose/data'), attempt('TEST-SOUND', 30, 'mix', 'Missing file. See "Audio setup".'));
  } });
});
