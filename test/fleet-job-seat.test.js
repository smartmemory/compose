/**
 * fleet-job-seat.test.js — COMP-ROOM-DAY 022: GET /api/fleet names the seat a job was started on, from the job registry's
 * start line. No line, no account or an odd one: no seat at all, and nothing else of the registry leaves the server.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import express from 'express';
import { attachFleetRoutes, resolveFleetReaders, withSeat } from '../server/fleet-routes.js';

const FIX = fileURLToPath(new URL('./fixtures/fleet', import.meta.url));
const line = (row) => `${JSON.stringify(row)}\n`;

test('a job carries the seat of its start line; one without a recorded seat carries none', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-seat-'));
  writeFileSync(join(dir, 's.jsonl'), line({ op: 'add', id: 'live-bash', session: 's', account: 'seat1', log: `${dir}/private.log` })
    + line({ op: 'done', id: 'live-bash', account: 'seat9' }) + '{"op":"add","account":"half a li\n'
    + line({ op: 'add', id: 'live-codex', session: 's', account: null }) + line({ op: 'add', id: 'claude-gone', session: 's', account: '../x y' }));
  const env = {
    PATH: process.env.PATH, FLEET_FIXTURE_SM: 'jobs', COMPOSE_FLEET_PYTHON: process.execPath, COMPOSE_FLEET_SM_STATUS: join(FIX, 'sm-status.mjs'),
    COMPOSE_FLEET_STRATUM_BIN: join(FIX, 'stratum.mjs'), COMPOSE_FLEET_CADENCE_SHADOW: join(FIX, 'shadow.jsonl'), COMPOSE_FLEET_DETACHED_DIR: dir, COMPOSE_FLEET_JOBS_DIR: dir,
  };
  const app = express();
  attachFleetRoutes(app, { env, readers: resolveFleetReaders(env), now: () => Date.now(), warn: () => {}, info: () => {} });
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
