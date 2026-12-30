// Billing boundary for our browser flows. The installed-looking programs only
// record their names. Force a real summary pass, including after an outage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import * as flows from '../scripts/flows/flow-env.mjs';
import { pollUntil } from './helpers/poll-until.js';

const programs = ['claude', 'codex', 'gemini'];

// The recorder precedes anything on the developer's PATH, even before the fix.
function recorder(t, sb) {
  const bin = join(sb.work, 'installed');
  mkdirSync(bin);
  for (const name of programs) {
    const exe = join(bin, name);
    writeFileSync(exe, '#!/bin/sh\necho ' + name + ' >>"$FLOW_RECORD"\nexit 93\n');
    chmodSync(exe, 0o700);
  }
  const config = {
    PATH: [bin, process.env.PATH].join(delimiter), FLOW_RECORD: join(sb.work, 'started'),
    NODE_ENV: 'development', COMPOSE_EFFORTS_OPS_ROOT: join(sb.ws, 'ops'),
    WAVE_CLAIMS_DIR: join(sb.work, 'test-claims'), STRATUM_STATE_ROOT: join(sb.work, 'test-runs'),
    COMPOSE_OWNER_QUEUE_FILE: join(sb.work, 'questions.jsonl'),
  };
  const before = { ...process.env };
  t.after(() => {
    for (const name of Object.keys(config)) {
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
    }
  });
  Object.assign(process.env, config);
  writeFileSync(config.COMPOSE_OWNER_QUEUE_FILE, '');
  return () => existsSync(config.FLOW_RECORD) ? readFileSync(config.FLOW_RECORD, 'utf8').trim() : '';
}

// Use a fresh wave for each pass so a cache hit cannot make this test green.
function wave(id) {
  const file = (dir, name, value) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), JSON.stringify(value));
  };
  const folder = join(process.env.COMPOSE_EFFORTS_OPS_ROOT, 'units', id);
  file(folder, 'wave.stratum.yaml', { flows: { wave: { steps: [{ id: 'work', do: 'BUILD unit=' + id }] } } });
  file(process.env.WAVE_CLAIMS_DIR, id + '.json', { wave: id, run_id: id, claims: {} });
  file(process.env.STRATUM_STATE_ROOT, id + '.json', { id, steps: { work: { status: 'ready', attempts: [] } } });
}

async function checkPass(base, id, recorded) {
  const get = async suffix => {
    const response = await fetch(base + '/api/efforts' + suffix, { signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 200);
    return response.json();
  };
  const doc = await get('');
  assert.ok(doc.efforts.some(e => e.id === id && e.pieces.length), 'the server saw the new work');
  const run = await pollUntil(async () => {
    const state = await get('/summaries/status');
    return !state.running && state.runs.find(r => r.efforts.includes(id));
  }, 'an effort summary was attempted for ' + id, { intervalMs: 100 });
  assert.equal(recorded(), '', 'the server called an installed agent');
  assert.equal(run.ok, false);
  assert.match(run.why, /exit 125: .*disabled/i);
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const gone = once(child, 'exit');
  flows.stopAll(child);
  await gone;
}

test('browser servers keep real agents out of effort summaries on start and restart', async t => {
  const sb = flows.makeSandbox('test-summary');
  let server;
  const cleanup = () => { flows.stopAll(server?.child); sb.remove(); };
  process.once('exit', cleanup);
  t.after(async () => {
    try { await stop(server?.child); }
    finally { process.off('exit', cleanup); sb.remove(); }
  });
  const recorded = recorder(t, sb);
  wave('TEST-BEFORE-WAVE');
  server = await flows.startServer(sb);
  const { base } = server;
  await checkPass(base, 'TEST-BEFORE-WAVE', recorded);
  await stop(server.child);
  wave('TEST-AFTER-WAVE');
  server = await server.restart();
  assert.equal(server.base, base);
  await checkPass(base, 'TEST-AFTER-WAVE', recorded);
});

test('all three flow commands refuse locally, leaving the caller’s PATH unchanged', t => {
  const sb = flows.makeSandbox('test-agents');
  t.after(sb.remove);
  const recorded = recorder(t, sb);
  const before = process.env.PATH;
  for (const name of programs) {
    const result = spawnSync(name, ['--version'], { cwd: sb.ws, env: flows.flowEnv(sb), encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 125, name);
    assert.match(result.stderr, /disabled/i);
  }
  assert.equal(recorded(), '');
  assert.equal(process.env.PATH, before);
});

test('a missing local command stops setup before a program on the developer PATH is eligible', t => {
  const sb = flows.makeSandbox('test-missing-agent');
  t.after(sb.remove);
  const recorded = recorder(t, sb);
  chmodSync(join(sb.agents, 'codex'), 0o600);
  assert.throws(() => flows.flowEnv(sb), /codex/);
  assert.equal(recorded(), '');
});
