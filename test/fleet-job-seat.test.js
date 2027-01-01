/**
 * fleet-job-seat.test.js — COMP-ROOM-DAY 022: GET /api/fleet names the seat a job was started on, from the job registry's
 * start line. No line, no account or an odd one: no seat at all, and nothing else of the registry leaves the server.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { FLEET_RECORD_PATHS, checkPathsAreRequired, fleetRecordEnv, isolateProcess, requireSandboxPaths } from './helpers/record-sandbox.js';

const box = isolateProcess('fleet-job-seat-');
const { attachFleetRoutes, resolveFleetReaders, withSeat } = await import('../server/fleet-routes.js');

const line = (row) => `${JSON.stringify(row)}\n`;

test('stops with the name of a record path that is missing or outside the made folder', () => {
  checkPathsAreRequired(fleetRecordEnv(box.root), box.root, FLEET_RECORD_PATHS);
});

test('a job carries the seat of its start line; one without a recorded seat carries none', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-seat-'));
  writeFileSync(join(dir, 's.jsonl'), line({ op: 'add', id: 'live-bash', session: 's', account: 'seat1', log: `${dir}/private.log` })
    + line({ op: 'done', id: 'live-bash', account: 'seat9' }) + '{"op":"add","account":"half a li\n'
    + line({ op: 'add', id: 'live-codex', session: 's', account: null }) + line({ op: 'add', id: 'claude-gone', session: 's', account: '../x y' }));
  const env = requireSandboxPaths({
    ...fleetRecordEnv(dir), PATH: process.env.PATH, FLEET_FIXTURE_SM: 'jobs', COMPOSE_FLEET_PYTHON: process.execPath,
    COMPOSE_FLEET_DETACHED_DIR: dir, COMPOSE_FLEET_JOBS_DIR: dir,
  }, dir, FLEET_RECORD_PATHS);
  const app = express();
  attachFleetRoutes(app, { env, readers: resolveFleetReaders(env), ownerQueueFile: null, now: () => Date.now(), warn: () => {}, info: () => {} });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const body = await (await fetch(`http://127.0.0.1:${server.address().port}/api/fleet`)).json();
    const jobs = Object.fromEntries(body.sources.sm_status.value.jobs.value.map((j) => [j.id, j]));
    assert.equal(jobs['live-bash'].seat, 'seat1');
    assert.equal('seat' in jobs['live-codex'], false, 'no account recorded is unknown');
    assert.equal('seat' in jobs['claude-gone'], false, 'a value that is no account name is not shown');
    assert.equal(JSON.stringify(body).includes(dir), false, 'no path of the registry leaves the server');
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a changed registry file is read again, a missing one or a session with a path in it gives no seat', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-seat-'));
  try {
    const file = join(dir, 's.jsonl');
    const seen = new Map();
    const jobs = [{ session: 's', id: 'a' }, { session: 's', id: 'b' }, { session: '../s', id: 'a' }, { session: 'gone', id: 'a' }];
    writeFileSync(file, line({ op: 'add', id: 'a', account: 'seat1' }));
    assert.deepEqual((await withSeat(jobs, dir, seen)).map((j) => j.seat), ['seat1', undefined, undefined, undefined]);
    appendFileSync(file, line({ op: 'add', id: 'b', account: 'seat2' }));
    assert.deepEqual((await withSeat(jobs, dir, seen)).map((j) => j.seat), ['seat1', 'seat2', undefined, undefined]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
