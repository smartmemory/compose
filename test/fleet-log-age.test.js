/**
 * fleet-log-age.test.js — COMP-V2-ACCEPTANCE-FIXES-1 (A08 F6): GET /api/fleet says how long a running job wrote nothing to its
 * own log, from the job's launch record. No record, no log or a dead job: no age at all, never 0.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { FLEET_RECORD_PATHS, checkPathsAreRequired, fleetRecordEnv, isolateProcess, requireSandboxPaths } from './helpers/record-sandbox.js';

const box = isolateProcess('fleet-log-age-');
const { attachFleetRoutes, resolveFleetReaders } = await import('../server/fleet-routes.js');

const NOW = Date.now();
/** The answer of GET /api/fleet with `dir` as the folder of the launch records and of the job registry. */
async function fleet(dir) {
  const env = requireSandboxPaths({
    ...fleetRecordEnv(dir), PATH: process.env.PATH, FLEET_FIXTURE_SM: 'jobs', COMPOSE_FLEET_PYTHON: process.execPath,
    COMPOSE_FLEET_DETACHED_DIR: dir, COMPOSE_FLEET_JOBS_DIR: dir,
  }, dir, FLEET_RECORD_PATHS);
  const app = express();
  attachFleetRoutes(app, { env, readers: resolveFleetReaders(env), ownerQueueFile: null, now: () => NOW, warn: () => {}, info: () => {} });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try { return await (await fetch(`http://127.0.0.1:${server.address().port}/api/fleet`)).json(); } finally { server.close(); }
}
const byId = (body) => Object.fromEntries(body.sources.sm_status.value.jobs.value.map((j) => [j.id, j]));
/** A log last written `min` minutes ago. */
function logOf(dir, name, min) {
  const log = join(dir, name);
  writeFileSync(log, 'started\n');
  utimesSync(log, new Date(NOW - min * 60_000), new Date(NOW - min * 60_000));
  return log;
}

test('stops with the name of a record path that is missing or outside the made folder', () => {
  checkPathsAreRequired(fleetRecordEnv(box.root), box.root, FLEET_RECORD_PATHS);
});

test('a job without a launch record has the age of the log that the job registry names, as on the Fleet page (A08-Ne)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-log-'));
  try {
    const add = (id, log) => `${JSON.stringify({ op: 'add', id, session: 's', log })}\n`;
    writeFileSync(join(dir, 's.jsonl'), add('live-bash', logOf(dir, 'worker.log', 50)) + add('live-codex', join(dir, 'gone.log')));
    const body = await fleet(dir);
    assert.equal(byId(body)['live-bash'].logAge, 50 * 60);
    assert.equal('logAge' in byId(body)['live-codex'], false, 'a log that is gone is unknown');
    assert.equal(JSON.stringify(body).includes(dir), false, 'the log path stays on the server');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a running job carries the age of its log; one that cannot be read carries none', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-log-'));
  const log = logOf(dir, 'worker.log', 33);
  writeFileSync(join(dir, 'live-bash.json'), JSON.stringify({ log }));
  writeFileSync(join(dir, 'live-codex.json'), JSON.stringify({ log: join(dir, 'gone.log') }));
  writeFileSync(join(dir, 'claude-gone.json'), JSON.stringify({ log }));
  try {
    const body = await fleet(dir);
    const jobs = byId(body);
    assert.equal(jobs['live-bash'].logAge, 33 * 60);
    assert.equal('logAge' in jobs['live-codex'], false, 'a log that is gone is unknown');
    assert.equal('logAge' in jobs['claude-gone'], false, 'a job that ended is not quiet');
    assert.equal(JSON.stringify(body).includes(dir), false, 'the log path stays on the server');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
