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
import fs from 'node:fs';
import { buildAllPayload } from '../src/components/cockpit/buildAllGsdControlState.js';
import { planBuildAll } from '../lib/build-all-plan.js';
import { load, save, writerProject } from './helpers/sweep-writers.js';
import { fileURLToPath } from 'node:url';
import { put, read } from './helpers/build-work.js';
import { startWords } from '../src/lib/startReceipts.js';
import { startIsClaimed, SWEEP, withBuildClaim } from '../lib/build-start-claim.js';
import { setFeatureStatus } from '../lib/feature-writer.js';
import { writeRoadmap } from '../lib/roadmap-gen.js';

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

async function start(t, cwd, confirmation, edit, { when = 'TEST-1', during, each, after } = {}) {
  const app = express();
  const started = [];
  jobs.set(cwd, { started, edit, when, during, each, after });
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
test('a label and progress edit between real completions keeps the original approved instructions', async t => {
  const { cwd, confirmation } = writerProject(t, { layout: 'table' });
  const instructions = new Map();
  const after = code => {
    if (code !== 'TEST-1') return;
    const before = read(cwd, 'ROADMAP.md');
    const text = before.replace('Work on TEST-2 | PLANNED', 'Reworded label | PLANNED')
      .replace('Work on TEST-3 | PLANNED', 'Work on TEST-3 | IN_PROGRESS');
    assert.match(text, /Reworded label/);
    assert.match(text, /TEST-3 \| IN_PROGRESS/);
    put(cwd, 'ROADMAP.md', text);
  };
  const { started, receipt } = await start(t, cwd, confirmation, undefined, {
    after, each: (code, description) => instructions.set(code, description),
  });
  assert.deepEqual(started, confirmation.features);
  assert.equal(instructions.get('TEST-2'), 'Work on TEST-2');
  assert.deepEqual(receipt.skipped, []);
  assert.equal(receipt.outcome, 'complete');
  assert.equal(load(cwd, 'TEST-3').status, 'COMPLETE');
});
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
  assert.match(leftOut.find(row => row.code === 'TEST-2').why, /blocked in its section/i);
});

test('name a conflicting location but keep an agreed mark short, both before and during a run', async t => {
  const { cwd, confirmation } = writerProject(t, { layout: 'table plus sections', filed: true });
  const text = read(cwd, 'ROADMAP.md');
  const parked = text.replace(tableRow, tableRow.replace('PLANNED', 'PARKED'));
  const both = parked.replace(section, section.replace('PLANNED', 'PARKED'));
  const why = () => planBuildAll({ cwd }).leftOut.find(row => row.code === 'TEST-2').why;
  put(cwd, 'ROADMAP.md', both);
  assert.equal(why(), 'parked');
  put(cwd, 'ROADMAP.md', parked);
  assert.equal(why(), 'parked in its table');
  put(cwd, 'ROADMAP.md', text);
  const { receipt } = await start(t, cwd, confirmation, () => parked);
  assert.equal(receipt.skippedReasons['TEST-2'], 'parked in its table');
  assert.match(receipt.fileHolds['TEST-2'], /PARKED in the table/);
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

function commandStatus(cwd, code, status) {
  execFileSync(process.execPath, [fileURLToPath(new URL('../bin/compose.js', import.meta.url)),
    'roadmap', 'set-status', code, status], { cwd, timeout: 60000 });
  assert.equal(load(cwd, code).status, status);
}

// The page submits only runnable codes. Stops outside that selection must
// survive both a separate command and each completion, without changing totals.
for (const [layout, where, line, status] of [
  ['table', 'table', tableRow, 'PARKED'],
  ['table plus sections', 'section', section, 'BLOCKED'],
  ['named phases', 'heading', '## TEST-2 — Work on TEST-2 (TEST-2) — PLANNED', 'PARKED'],
]) {
  test('a hold before preview stays in its ' + where + ' and on both receipts', async t => {
    const { cwd } = writerProject(t, { layout, filed: true });
    const stop = line.replace('PLANNED', status);
    put(cwd, 'ROADMAP.md', read(cwd, 'ROADMAP.md').replace(line, stop));
    const selected = buildAllPayload(planBuildAll({ cwd }));
    assert.deepEqual(selected.features, ['TEST-1', 'TEST-3']);
    const { started, result, receipt } = await start(t, cwd, selected, undefined,
      { during: layout === 'table' ? () => fileAnother(cwd) : undefined });
    assert.deepEqual(started, selected.features);
    assert.deepEqual(receipt.skipped, []);
    assert.equal(receipt.outcome, 'complete');
    assert.ok(read(cwd, 'ROADMAP.md').includes(stop), 'the file keeps the hold');
    assert.equal(load(cwd, 'TEST-2').status, 'PLANNED');
    const next = planBuildAll({ cwd });
    assert.ok(!next.order.some(row => row.code === 'TEST-2'));
    assert.match(next.leftOut.find(row => row.code === 'TEST-2').why, new RegExp(status, 'i'));
    assert.match(receipt.fileHolds['TEST-2'], new RegExp(status + '.*' + where, 'i'));
    assert.deepEqual(Object.keys(receipt.fileHolds), ['TEST-2']);
    assert.deepEqual(result.startResult.fileHolds, receipt.fileHolds);
    if (status === 'PARKED') {
      assert.match(receipt.fileHolds['TEST-2'], /compose roadmap set-status TEST-2 PARKED/);
      commandStatus(cwd, 'TEST-2', status);
      assert.equal(planBuildAll({ cwd }).order.some(r => r.code === 'TEST-2'), false);
    } else assert.doesNotMatch(receipt.fileHolds['TEST-2'], /set-status TEST-2 BLOCKED/);
  });
}

test('a hold recorded before preview is not reported as file-only', async t => {
  const { cwd } = writerProject(t, { layout: 'table' });
  commandStatus(cwd, 'TEST-2', 'PARKED');
  const selected = buildAllPayload(planBuildAll({ cwd }));
  const { started, receipt } = await start(t, cwd, selected);
  assert.deepEqual(started, ['TEST-1', 'TEST-3']);
  assert.equal(receipt.fileHolds, undefined);
});

test('a later edit to work outside the request survives and an explicitly lifted mark stays lifted', async t => {
  const { cwd } = writerProject(t, { layout: 'table' });
  put(cwd, 'ROADMAP.md', read(cwd, 'ROADMAP.md').replace(tableRow, tableRow.replace('PLANNED', 'PARKED')));
  const preview = planBuildAll({ cwd });
  const selection = buildAllPayload({ ...preview, order: preview.order.slice(0, 1) });
  const edit = text => text.replace('TEST-3 | PLANNED', 'TEST-3 | BLOCKED');
  const during = () => {
    commandStatus(cwd, 'TEST-2', 'PARKED');
    commandStatus(cwd, 'TEST-2', 'PLANNED');
  };
  const { started, receipt } = await start(t, cwd, selection, edit, { during });
  assert.deepEqual(started, ['TEST-1']);
  assert.deepEqual(receipt.skipped, []);
  assert.deepEqual(Object.keys(receipt.fileHolds), ['TEST-3']);
  assert.deepEqual(planBuildAll({ cwd }).order.map(r => r.code), ['TEST-2']);
});

test('a stop made during the run has both a skip reason and a file-only notice', async t => {
  const { cwd, confirmation } = writerProject(t, { layout: 'table' });
  const park = text => text.replace(tableRow, tableRow.replace('PLANNED', 'PARKED'));
  const { started, result, receipt } = await start(t, cwd, confirmation, park);
  assert.deepEqual(started, ['TEST-1', 'TEST-3']);
  assert.equal(receipt.skippedReasons['TEST-2'], 'parked');
  assert.match(receipt.fileHolds['TEST-2'], /compose roadmap set-status TEST-2 PARKED/);
  assert.deepEqual(result.startResult.fileHolds, receipt.fileHolds);
});

test('a later status command can lift the hold set by its earlier command in the same batch', async t => {
  const { cwd, confirmation } = writerProject(t, { layout: 'table' });
  const each = code => {
    if (code === 'TEST-1') commandStatus(cwd, 'TEST-3', 'PARKED');
    if (code === 'TEST-2') {
      assert.match(read(cwd, 'ROADMAP.md'), /TEST-3 \| PARKED/);
      commandStatus(cwd, 'TEST-3', 'PLANNED');
      assert.match(read(cwd, 'ROADMAP.md'), /TEST-3 \| PLANNED/);
    }
  };
  const { started, result } = await start(t, cwd, confirmation, undefined, { each });
  assert.deepEqual(started, confirmation.features);
  assert.deepEqual(result.skipped, []);
});

test('the status writer can resume a blocked worker and release its dependents', async t => {
  const { cwd } = writerProject(t, { layout: 'table' });
  save(cwd, 'TEST-3', { ...load(cwd, 'TEST-3'), depends_on: ['TEST-1'] });
  const confirmation = buildAllPayload(planBuildAll({ cwd }));
  const during = async () => {
    for (const status of ['IN_PROGRESS', 'BLOCKED', 'IN_PROGRESS']) {
      await setFeatureStatus(cwd, { code: 'TEST-1', status });
      assert.ok(read(cwd, 'ROADMAP.md').includes('TEST-1 | ' + status + ' |'));
    }
  };
  const { started } = await start(t, cwd, confirmation, undefined, { during });
  assert.deepEqual(started, confirmation.features);
  assert.match(read(cwd, 'ROADMAP.md'), /TEST-1 \| COMPLETE/);
});

for (const [what, change, reason] of [
  ['a different stop', line => line.replace('PARKED', 'BLOCKED'), /blocked/],
  ['a removal', () => '', /removed/],
]) {
  test('resuming through Compose keeps ' + what + ' in the file', async t => {
    const { cwd, confirmation } = writerProject(t, { layout: 'table' });
    const during = async () => {
      await setFeatureStatus(cwd, { code: 'TEST-2', status: 'PARKED' });
      put(cwd, 'ROADMAP.md', read(cwd, 'ROADMAP.md').replace(/^\|.*TEST-2 \| PARKED \|$/m, change));
      await setFeatureStatus(cwd, { code: 'TEST-2', status: 'PLANNED' });
    };
    const { started, result } = await start(t, cwd, confirmation, undefined, { during });
    assert.deepEqual(started, ['TEST-1', 'TEST-3']);
    assert.match(result.skippedReasons['TEST-2'], reason);
  });
}

test('resuming an item brings its own section along, leaving the example and note intact', async t => {
  const { cwd, confirmation } = writerProject(t, { layout: 'table plus sections' });
  const example = '~~~md\n**Status:** PARKED\n~~~';
  const edit = text => text.replace(section,
    '### TEST-2 — Work on TEST-2\n' + example + '\n**Status:** `PARKED` (check scope)\nNotes for TEST-2');
  const { started, receipt } = await start(t, cwd, confirmation, edit);
  assert.deepEqual(started, ['TEST-1', 'TEST-3']);
  assert.match(receipt.skippedReasons['TEST-2'], /parked in its section/);
  commandStatus(cwd, 'TEST-2', 'PARKED');
  commandStatus(cwd, 'TEST-2', 'PLANNED');
  assert.ok(read(cwd, 'ROADMAP.md').includes(example + '\n**Status:** `PLANNED` (check scope)'));
  assert.deepEqual(planBuildAll({ cwd }).order.map(r => r.code), ['TEST-2']);
});

test('a finished row and record outweigh an old section mark on the preview and the next start', async t => {
  const { cwd } = writerProject(t, { layout: 'table plus sections' });
  put(cwd, 'ROADMAP.md', read(cwd, 'ROADMAP.md').replace('**Status:** COMPLETE', '**Status:** PARKED'));
  const confirmation = buildAllPayload(planBuildAll({ cwd }));
  assert.deepEqual(confirmation.features, ['TEST-1', 'TEST-2', 'TEST-3']);
  const { started } = await start(t, cwd, confirmation);
  assert.deepEqual(started, confirmation.features);
});

test('a newly parked section still stops an already finished prerequisite', async t => {
  const { cwd, confirmation } = writerProject(t, { layout: 'table plus sections' });
  const { started, receipt } = await start(t, cwd, confirmation,
    text => text.replace('**Status:** COMPLETE', '**Status:** PARKED'));
  assert.deepEqual(started, ['TEST-1', 'TEST-3']);
  assert.match(receipt.skippedReasons['TEST-2'], /OLD-1.*parked in its section/);
});

test('the name of a badge in a title is not a status', t => {
  const { cwd } = writerProject(t, { layout: 'table plus sections' });
  put(cwd, 'ROADMAP.md', read(cwd, 'ROADMAP.md').replace(section, '### TEST-2 — Show the `BLOCKED` badge'));
  assert.deepEqual(planBuildAll({ cwd }).order.map(row => row.code), ['TEST-1', 'TEST-2', 'TEST-3']);
});

test('a save after the renderer writes its temporary file wins over replacement', async t => {
  const { cwd, plan } = writerProject(t, { layout: 'table' });
  const path = join(cwd, 'ROADMAP.md');
  const changed = read(cwd, 'ROADMAP.md').replace(tableRow, tableRow.replace('PLANNED', 'PARKED'));
  await withBuildClaim(cwd, SWEEP, 'all', async () => {
    const write = fs.writeFileSync;
    try {
      fs.writeFileSync = function (file, ...args) {
        const result = write.call(this, file, ...args);
        if (String(file).startsWith(path + '.tmp.')) write(path, changed);
        return result;
      };
      assert.throws(() => writeRoadmap(cwd), /roadmap changed during Build all/);
    } finally { fs.writeFileSync = write; }
    assert.equal(read(cwd, 'ROADMAP.md'), changed);
    assert.equal(fs.readdirSync(cwd).some(name => name.startsWith('ROADMAP.md.tmp.')), false);
  }, undefined, plan.sweep.selection);
});
