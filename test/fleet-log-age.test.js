/**
 * fleet-log-age.test.js — COMP-V2-ACCEPTANCE-FIXES-1 (A08 F6): GET /api/fleet says how long a running job wrote nothing to its
 * own log, from the job's launch record. No record, no log or a dead job: no age at all, never 0.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import express from 'express';
import { attachFleetRoutes, resolveFleetReaders } from '../server/fleet-routes.js';

const FIX = fileURLToPath(new URL('./fixtures/fleet', import.meta.url));

test('a running job carries the age of its log; one that cannot be read carries none', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-log-'));
  const now = Date.now();
  const log = join(dir, 'worker.log');
  writeFileSync(log, 'started\n');
  utimesSync(log, new Date(now - 33 * 60_000), new Date(now - 33 * 60_000));
  writeFileSync(join(dir, 'live-bash.json'), JSON.stringify({ log }));
  writeFileSync(join(dir, 'live-codex.json'), JSON.stringify({ log: join(dir, 'gone.log') }));
  writeFileSync(join(dir, 'claude-gone.json'), JSON.stringify({ log }));
  const env = {
    PATH: process.env.PATH, FLEET_FIXTURE_SM: 'jobs', COMPOSE_FLEET_PYTHON: process.execPath, COMPOSE_FLEET_SM_STATUS: join(FIX, 'sm-status.mjs'),
    COMPOSE_FLEET_STRATUM_BIN: join(FIX, 'stratum.mjs'), COMPOSE_FLEET_CADENCE_SHADOW: join(FIX, 'shadow.jsonl'), COMPOSE_FLEET_DETACHED_DIR: dir,
  };
  const app = express();
  attachFleetRoutes(app, { env, readers: resolveFleetReaders(env), now: () => now, warn: () => {}, info: () => {} });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const body = await (await fetch(`http://127.0.0.1:${server.address().port}/api/fleet`)).json();
    const jobs = Object.fromEntries(body.sources.sm_status.value.jobs.value.map((j) => [j.id, j]));
    assert.equal(jobs['live-bash'].logAge, 33 * 60);
    assert.equal('logAge' in jobs['live-codex'], false, 'a log that is gone is unknown');
    assert.equal('logAge' in jobs['claude-gone'], false, 'a job that ended is not quiet');
    assert.equal(JSON.stringify(body).includes(dir), false, 'the log path stays on the server');
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});
