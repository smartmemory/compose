/**
 * fleet-job-facts.test.js: COMP-ROOM-FLEET (A08-G4): GET /api/fleet says when a job started, which unit it works on, in which
 * folder and on which branch, each from the record made at its start. What nobody recorded is missing, never guessed. Opening
 * the folder names the job, so no path has to reach the page.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import express from 'express';
import { attachFleetRoutes, resolveFleetReaders } from '../server/fleet-routes.js';

const FIX = fileURLToPath(new URL('./fixtures/fleet', import.meta.url));
const START = 1793350000;

async function serve(setup, run) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'fleet-facts-')));
  const dirs = { detached: join(home, 'detached'), jobs: join(home, 'jobs'), trees: join(home, 'trees') };
  for (const d of Object.values(dirs)) mkdirSync(d);
  const lines = (path, rows) => writeFileSync(path, rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n');
  setup({ home, ...dirs, lines, record: (id, o) => writeFileSync(join(dirs.detached, `${id}.json`), JSON.stringify(o)) });
  const env = {
    PATH: process.env.PATH, FLEET_FIXTURE_SM: 'jobs', COMPOSE_FLEET_PYTHON: process.execPath, COMPOSE_FLEET_SM_STATUS: join(FIX, 'sm-status.mjs'),
    COMPOSE_FLEET_STRATUM_BIN: join(FIX, 'stratum.mjs'), COMPOSE_FLEET_CADENCE_SHADOW: join(FIX, 'shadow.jsonl'),
    COMPOSE_FLEET_DETACHED_DIR: dirs.detached, COMPOSE_FLEET_JOBS_DIR: dirs.jobs, COMPOSE_FLEET_WORKTREES_DIR: dirs.trees,
  };
  const opened = [];
  const before = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = 'fixture';
  const app = express();
  app.use(express.json());
  attachFleetRoutes(app, { env, readers: resolveFleetReaders(env), warn: () => {}, info: () => {}, openPath: { home, platform: 'darwin', spawner: (argv) => opened.push(argv) } });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const text = await (await fetch(`${base}/api/fleet`)).text();
    const jobs = Object.fromEntries(JSON.parse(text).sources.sm_status.value.jobs.value.map((j) => [j.id, j]));
    const open = async (body) => (await fetch(`${base}/api/fleet/open-path`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-compose-token': 'fixture' }, body: JSON.stringify(body) })).json();
    await run({ home, jobs, text, open, opened });
  } finally { if (before === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = before; server.close(); rmSync(home, { recursive: true, force: true }); }
}

test('a job carries its start, unit, folder and branch from its launch record; no whole path leaves the server', async () => {
  await serve(({ home, record, trees, lines }) => {
    mkdirSync(join(home, 'work', 'fix-a', 'compose'), { recursive: true });
    record('live-codex', { session: 's', started_ts: START, mark: 'm2', roadmap: { unit: 'UNIT-1' }, cwd: join(home, 'ops'), records_root: join(home, 'Shop') });
    record('live-bash', { session: 's', started_ts: START, cwd: join(home, 'ops') });
    lines(join(trees, 'live-codex.jsonl'), [
      { event: 'created', path: join(home, 'old', 'tree'), branch: 'old', mark: 'm1' }, // an earlier job of the same name
      { event: 'created', path: join(home, 'work', 'probe'), branch: '', mark: 'm2' },
      { event: 'created', path: join(home, 'work', 'fix-a', 'compose'), branch: 'agent/fix-a', mark: 'm2' },
      { event: 'created', path: join(home, 'work', 'over'), branch: 'agent/over', mark: 'm2' },
      { event: 'removed', path: join(home, 'work', 'over'), mark: 'm2' },
      '{torn',
    ]);
  }, async ({ home, jobs, text, open, opened }) => {
    const j = jobs['live-codex'];
    assert.equal(j.startedAt, new Date(START * 1000).toISOString());
    assert.equal(j.unit, 'UNIT-1');
    // B-FL/B-JF: what the job belongs to is always answered, and a missing fact is named as missing.
    assert.deepEqual(j.scope, { unit: 'UNIT-1', project: 'Shop', attempt: 'm2' });
    assert.deepEqual(jobs['live-bash'].scope, { unit: 'not recorded', project: 'ops', attempt: 'not recorded' });
    assert.deepEqual(jobs['claude-gone'].scope, { unit: 'not recorded', project: 'not recorded', attempt: 'not recorded' });
    assert.deepEqual(j.places, [{ folder: 'fix-a/compose', branch: 'agent/fix-a' }, { folder: 'work/probe' }]);
    assert.equal(text.includes(home), false, 'whole paths stay on the server');
    for (const k of ['startedAt', 'unit', 'places']) assert.equal(k in jobs['claude-gone'], false, `${k} of a job without a record is unknown`);

    assert.equal((await open({ job: 'live-codex', session: 's', folder: 'fix-a/compose' })).status, 'accepted');
    assert.deepEqual(opened, [['open', join(home, 'work', 'fix-a', 'compose')]]);
    for (const bad of [{ job: 'live-codex', session: 's', folder: 'work/over' }, { job: 'live-codex', session: 'other', folder: 'fix-a/compose' },
      { job: '../live-codex', session: 's', folder: 'fix-a/compose' }, { job: 'claude-gone', session: 's', folder: 'fix-a/compose' }]) {
      const reply = await open(bad);
      assert.equal(reply.status, 'rejected', JSON.stringify(bad));
      assert.equal(JSON.stringify(reply).includes(home), false);
    }
    assert.equal(opened.length, 1);
  });
});

test('without a launch record the job list and the unit folder are read; a record of another job of that name is not', async () => {
  await serve(({ home, jobs, record, lines }) => {
    const units = join(home, 'units', 'UNIT-2'); mkdirSync(units, { recursive: true });
    lines(join(jobs, 's.jsonl'), [
      { op: 'add', id: 'live-bash', session: 's', ts: '2026-12-24T03:00:00Z', mark: 'old', report: join(units, 'report.md') },
      { op: 'add', id: 'live-bash', session: 's', ts: '2026-12-24T04:05:00Z', mark: 'new', report: join(units, 'report.md') },
      { op: 'add', id: 'claude-gone', session: 's', ts: START, mark: 'g2', report: join(units, 'report.md') },
    ]);
    writeFileSync(join(units, 'live-bash.job.json'), JSON.stringify({ mark: 'new', session: 's', unit: 'UNIT-2', worktree: join(home, 'w', 'one'), branch: 'agent/one' }));
    writeFileSync(join(units, 'claude-gone.job.json'), JSON.stringify({ mark: 'g1', session: 's', unit: 'WRONG', worktree: join(home, 'w', 'two'), branch: 'wrong' }));
    record('live-codex', { session: 'someone-else', started_ts: START, roadmap: { unit: 'WRONG' } });
  }, async ({ jobs }) => {
    assert.equal(jobs['live-bash'].startedAt, '2026-12-24T04:05:00.000Z');
    assert.equal(jobs['live-bash'].unit, 'UNIT-2');
    assert.deepEqual(jobs['live-bash'].places, [{ folder: 'w/one', branch: 'agent/one' }]);
    assert.equal(jobs['claude-gone'].startedAt, new Date(START * 1000).toISOString());
    assert.equal(jobs['claude-gone'].unit, 'UNIT-2', 'the unit folder its own report lies in, not the record of the other job');
    assert.equal('places' in jobs['claude-gone'], false);
    assert.equal(jobs['live-bash'].scope.attempt, 'new');
    assert.equal('unit' in jobs['live-codex'], false, 'another session\'s record');
  });
});
