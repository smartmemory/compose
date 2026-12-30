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
import { fileURLToPath } from 'node:url';
import { put, read } from './helpers/build-work.js';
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
  ['park only the named heading', 'named phases', true, '## TEST-2 — Work on TEST-2 (TEST-2) — PLANNED', 'PARKED'],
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

// A separate command can file work while the worker is still running.
function fileAnother(cwd) {
  execFileSync(process.execPath, [fileURLToPath(new URL('../bin/compose.js', import.meta.url)),
    'roadmap', 'file', 'OTHER-1', '--title', 'Unrelated', '--roadmap', join(cwd, 'ROADMAP.md'),
    '--features', join(cwd, 'docs/features')], { cwd, timeout: 60000 });
  assert.match(read(cwd, 'ROADMAP.md'), /\| OTHER-1 \|/);
}

for (const [label, replacement] of [['parked', tableRow.replace('PLANNED', 'PARKED')], ['removed', '']]) {
  const change = text => text.replace(tableRow, replacement);
  const check = (cwd, started, receipt) => {
    assert.deepEqual(started, ['TEST-1', 'TEST-3']);
    assert.equal(load(cwd, 'TEST-2').status, 'PLANNED');
    assert.match(startWords({ state: receipt.state, receipt }), /TEST-2.*(parked|removed|no longer)/i);
    if (replacement) assert.ok(read(cwd, 'ROADMAP.md').includes(replacement));
    else assert.doesNotMatch(read(cwd, 'ROADMAP.md'), /\| TEST-2 \|/);
  };

  test('a separate filing keeps a ' + label + ' row during Build all', async t => {
    const { cwd, confirmation } = writerProject(t, { layout: 'table' });
    const { started, receipt } = await start(t, cwd, confirmation, change, { during: () => fileAnother(cwd) });
    check(cwd, started, receipt);
    assert.equal(load(cwd, 'OTHER-1').status, 'PLANNED');
  });

  test('a row ' + label + ' after preview stays out through later completions', async t => {
    const { cwd } = writerProject(t, { layout: 'table' });
    // Removing TEST-2 must not also change the dependency policy in this case.
    save(cwd, 'TEST-1', { ...load(cwd, 'TEST-1'), depends_on: [] });
    const confirmation = buildAllPayload(planBuildAll({ cwd }));
    put(cwd, 'ROADMAP.md', change(read(cwd, 'ROADMAP.md')));
    assert.equal(planBuildAll({ cwd }).policy, 'declared');
    const { started, receipt } = await start(t, cwd, confirmation);
    check(cwd, started, receipt);
  });
}

test('a completed prerequisite parked by hand stops its dependent and keeps its mark', async t => {
  const { cwd, confirmation } = writerProject(t, { layout: 'table' });
  const park = text => text.replace('OLD-1 | Work on OLD-1 | COMPLETE', 'OLD-1 | Work on OLD-1 | PARKED');
  const { started, receipt } = await start(t, cwd, confirmation, park);
  assert.deepEqual(started, ['TEST-1', 'TEST-3']);
  assert.match(startWords({ state: receipt.state, receipt }), /TEST-2.*OLD-1.*parked/i);
  assert.match(read(cwd, 'ROADMAP.md'), /OLD-1 \| Work on OLD-1 \| PARKED/);
  assert.equal(load(cwd, 'OLD-1').status, 'COMPLETE');
});

test('a completed prerequisite removed by hand cannot be replaced by its finished record', async t => {
  const { cwd, confirmation } = writerProject(t, { layout: 'table' });
  const drop = text => text.replace(/^\| 4 \| OLD-1 \|.*\n/m, '');
  const { started, receipt } = await start(t, cwd, confirmation, drop);
  assert.deepEqual(started, ['TEST-1', 'TEST-3']);
  assert.match(startWords({ state: receipt.state, receipt }), /TEST-2.*OLD-1.*removed/i);
  assert.doesNotMatch(read(cwd, 'ROADMAP.md'), /\| OLD-1 \|/);
});

test('a row first printed by an unrelated filing can be removed before completion', async t => {
  const { cwd, confirmation } = writerProject(t, { layout: 'in phase', filed: true });
  const during = () => {
    fileAnother(cwd);
    const before = read(cwd, 'ROADMAP.md');
    const next = before.replace(/^\| [^|]+ \| TEST-2 \|.*\n/m, '');
    assert.notEqual(before, next, 'the separate writer added a row for TEST-2');
    put(cwd, 'ROADMAP.md', next);
  };
  const { started, receipt } = await start(t, cwd, confirmation, undefined, { during });
  assert.deepEqual(started, ['TEST-1', 'TEST-3']);
  assert.match(startWords({ state: receipt.state, receipt }), /TEST-2.*removed/i);
  const final = read(cwd, 'ROADMAP.md');
  assert.doesNotMatch(final, /\| TEST-2 \|/);
  assert.match(final, /### TEST-2 — Work on TEST-2/);
  assert.match(final, /\| OTHER-1 \|/);
});

test('a heading can stop a completed prerequisite while an example remains just an example', async t => {
  const { cwd, confirmation } = writerProject(t, { layout: 'named phases', filed: true });
  const park = text => text.replace('Work on OLD-1 (OLD-1) — COMPLETE', 'Work on OLD-1 (OLD-1) — BLOCKED (check again)')
    .replace('# Roadmap', '# Roadmap\n\n~~~md\n## Example (TEST-3) — PARKED\n~~~');
  const { started, result } = await start(t, cwd, confirmation, park);
  assert.deepEqual(started, ['TEST-1', 'TEST-3']);
  assert.match(result.skippedReasons['TEST-2'], /OLD-1.*blocked/i);
  assert.ok(read(cwd, 'ROADMAP.md').includes('Work on OLD-1 (OLD-1) — BLOCKED (check again)'));
});

test('the review list keeps a hold in a filed section even when its table is open', t => {
  const { cwd } = writerProject(t, { layout: 'table plus sections', filed: true });
  put(cwd, 'ROADMAP.md', read(cwd, 'ROADMAP.md').replace(section, section.replace('PLANNED', 'BLOCKED')));
  const { order, leftOut } = planBuildAll({ cwd });
  assert.deepEqual(order.map(row => row.code), ['TEST-1', 'TEST-3']);
  assert.match(leftOut.find(row => row.code === 'TEST-2').why, /blocked/i);
});

test('removing the only declaration before confirmation also requires review of the new order', t => {
  const { cwd, confirmation, plan } = writerProject(t, { layout: 'table' });
  assert.equal(plan.policy, 'declared');
  put(cwd, 'ROADMAP.md', read(cwd, 'ROADMAP.md').replace(tableRow, ''));
  const after = planBuildAll({ cwd, ...confirmation });
  assert.equal(after.policy, 'legacy-order');
  assert.deepEqual(after.order, []);
  assert.deepEqual(after.leftOut.map(r => r.code), ['TEST-1', 'TEST-3']);
  for (const row of after.leftOut) assert.match(row.why, /source or prerequisites changed/i);
});

for (const action of ['parked', 'removed']) {
  test('a record-only prerequisite first printed during Build all can be ' + action, async t => {
    const { cwd } = writerProject(t, { layout: 'table', offList: true });
    save(cwd, 'TEST-3', { ...load(cwd, 'TEST-3'), depends_on: ['OLD-1'] });
    const confirmation = buildAllPayload(planBuildAll({ cwd }));
    assert.deepEqual(confirmation.features, ['TEST-1', 'TEST-2', 'TEST-3']);
    assert.doesNotMatch(read(cwd, 'ROADMAP.md'), /\| OLD-1 \|/);
    const edit = text => text.replace(/^\| [^|]+ \| OLD-1 \|.*\n/m, row =>
      action === 'parked' ? row.replace('COMPLETE', 'PARKED') : '');
    const { started, receipt } = await start(t, cwd, confirmation, edit, { when: 'TEST-2' });
    assert.deepEqual(started, ['TEST-1', 'TEST-2']);
    assert.match(startWords({ state: receipt.state, receipt }), new RegExp('TEST-3.*OLD-1.*' + action));
    assert.equal(load(cwd, 'OLD-1').status, 'COMPLETE');
    const final = read(cwd, 'ROADMAP.md');
    if (action === 'parked') assert.match(final, /OLD-1 \| Work on OLD-1 \| PARKED/);
    else assert.doesNotMatch(final, /\| OLD-1 \|/);
  });
}
