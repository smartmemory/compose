// Edit while the first item is running, before the real writer can replace
// the edit. Exercise the HTTP receipt the page reads and the next start.
import './helpers/own-port.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { once } from 'node:events';
import { join } from 'node:path';
import express from 'express';
import { jobs } from './helpers/sweep-delivery.js';
import { execFileSync } from 'node:child_process';
import { buildAllPayload } from '../src/components/cockpit/buildAllGsdControlState.js';
import { planBuildAll } from '../lib/build-all-plan.js';
import { load, save, writerProject } from './helpers/sweep-writers.js';
import { read } from './helpers/build-work.js';
import { startWords } from '../src/lib/startReceipts.js';
import { startIsClaimed, SWEEP } from '../lib/build-start-claim.js';

// Only the worker boundary is local. Never fall back to a real provider.
async function localRoutes() {
  let selected = false;
  const batch = new URL('../lib/build-all.js', import.meta.url).href;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL !== batch || specifier !== './build.js') return next(specifier, context);
      selected = true;
      return { url: new URL('./helpers/sweep-delivery.js', import.meta.url).href, shortCircuit: true };
    },
  });
  try {
    const { attachBuildRoutes } = await import('../server/build-routes.js');
    assert.equal(selected, true, 'Refuse to run without the local worker');
    return attachBuildRoutes;
  } finally { hooks.deregister(); }
}
const attach = await localRoutes();

async function start(t, cwd, confirmation, edit, { when = 'TEST-1', during } = {}) {
  const app = express();
  const started = [];
  jobs.set(cwd, { started, edit, when, during });
  const prior = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = 'test-build-all-only';
  t.after(() => {
    jobs.delete(cwd);
    if (prior === undefined) delete process.env.COMPOSE_API_TOKEN;
    else process.env.COMPOSE_API_TOKEN = prior;
  });
  app.use(express.json());
  attach(app, { getTargetRoot: () => cwd, getDataDir: () => join(cwd, '.compose/data') });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const send = body => fetch('http://127.0.0.1:' + server.address().port + '/api/build/start', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-compose-token': process.env.COMPOSE_API_TOKEN },
    body: JSON.stringify(body),
  }).then(r => r.json());
  const result = await send(confirmation);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.failed, []);
  assert.equal(startIsClaimed(cwd, SWEEP), false);
  assert.equal(load(cwd, 'TEST-1').status, 'COMPLETE');
  const repeated = await send({ ...confirmation, request: result.request });
  assert.equal(repeated.repeated, true);
  return { started, result, receipt: repeated.receipt };
}

const tableRow = '| 2 | TEST-2 | Work on TEST-2 | PLANNED |';
const section = '### TEST-2 — Work on TEST-2\n**Status:** PLANNED\nNotes for TEST-2';
for (const [label, layout, filed, before, status] of [
  ['park a row', 'table', false, tableRow, 'PARKED'],
  ['block a filed section', 'in phase', true, section, 'BLOCKED'],
  ['park a plain section', 'sections', false, section, 'PARKED'],
  ['remove a row', 'table', false, tableRow, null],
  ['remove a filed section', 'in phase', true, section, null],
  ['remove a plain section', 'sections', false, section, null],
  ['remove only the row', 'table plus sections', true, tableRow, null],
  ['block only the section', 'table plus sections', true, section, 'BLOCKED'],
]) {
  test('Build all keeps a manual hold during an earlier build: ' + label, async t => {
    const { cwd, confirmation } = writerProject(t, { layout, filed });
    assert.deepEqual(confirmation.features, ['TEST-1', 'TEST-2', 'TEST-3']);
    const after = status ? before.replace('PLANNED', status) : '';
    const { started, result, receipt } = await start(t, cwd, confirmation, text => text.replace(before, after));
    assert.deepEqual(started, ['TEST-1', 'TEST-3']);
    assert.deepEqual(result.built, started);
    assert.deepEqual(result.skipped, ['TEST-2']);
    assert.equal(load(cwd, 'TEST-2').status, 'PLANNED', 'the edit cannot silently change the record');
    assert.equal(load(cwd, 'TEST-3').status, 'COMPLETE');
    const text = read(cwd, 'ROADMAP.md');
    if (status) assert.ok(text.includes(after), 'keep the edited text through the next completion');
    else if (before === tableRow) assert.doesNotMatch(text, /\| TEST-2 \|/);
    else assert.doesNotMatch(text, /### TEST-2|\| TEST-2 \|/);
    const why = status ?? 'removed|no longer|deleted';
    assert.match(result.skippedReasons['TEST-2'], new RegExp(why, 'i'));
    assert.match(startWords({ state: receipt.state, receipt }), new RegExp('TEST-2.*(' + why + ')', 'i'));
  });
}

test('a held prerequisite blocks its consumer, including after a render in another process', async t => {
  const { cwd } = writerProject(t, { layout: 'table' });
  save(cwd, 'TEST-3', { ...load(cwd, 'TEST-3'), depends_on: ['TEST-2'] });
  const confirmation = buildAllPayload(planBuildAll({ cwd }));
  const during = () => {
    const render = new URL('../lib/roadmap-gen.js', import.meta.url).href;
    execFileSync(process.execPath, ['--input-type=module', '-e',
      'import { writeRoadmap } from ' + JSON.stringify(render) + '; writeRoadmap(process.cwd());'], { cwd, timeout: 60000 });
  };
  const parked = tableRow.replace('PLANNED', 'PARKED (check scope)');
  const { started, result, receipt } = await start(t, cwd, confirmation, text => text.replace(tableRow, parked), { during });
  assert.deepEqual(started, ['TEST-1']);
  assert.equal(result.skippedReasons['TEST-2'], 'parked');
  assert.match(result.skippedReasons['TEST-3'], /dependency TEST-2 blocked/);
  assert.match(startWords({ state: receipt.state, receipt }), /TEST-2.*parked.*TEST-3.*dependency TEST-2/);
  assert.ok(read(cwd, 'ROADMAP.md').includes(parked));
});

test('a row generated after the first completion can be removed during the second build', async t => {
  const { cwd, confirmation } = writerProject(t, { layout: 'in phase', filed: true });
  const remove = text => text.replace(/^\| [^|]+ \| TEST-3 \|.*\n/m, '');
  const { started, result } = await start(t, cwd, confirmation, remove, { when: 'TEST-2' });
  assert.deepEqual(started, ['TEST-1', 'TEST-2']);
  assert.match(result.skippedReasons['TEST-3'], /removed/i);
  const final = read(cwd, 'ROADMAP.md');
  assert.doesNotMatch(final, /\| TEST-3 \|/);
  assert.match(final, /### TEST-3 — Work on TEST-3/);
});
