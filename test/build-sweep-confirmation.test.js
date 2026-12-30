// Real, disposable Git projects. Exercise the preview, every start check and
// the same completion writer that a successful build uses, without an agent.
import './helpers/own-port.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { project, put, git } from './helpers/build-work.js';
import { checkBuildStart, openPrerequisites, planBuildAll } from '../lib/build-all-plan.js';
import { buildAllPayload } from '../src/components/cockpit/buildAllGsdControlState.js';
import { completionGate } from '../lib/completion-gate.js';

const write = (cwd, path, data) => put(cwd, path, JSON.stringify(data, null, 2) + '\n');
const record = (cwd, code, extra) => write(cwd, 'docs/features/' + code + '/feature.json',
  { code, status: 'PLANNED', description: 'Work on ' + code, ...extra });
const table = codes => ['# Roadmap', '', '## Phase 1: Now', '', '| # | Feature | Item | Status |',
  '|---|---|---|---|', ...codes.map((code, i) => '| ' + (i + 1) + ' | ' + code + ' | Work on ' + code + ' | PLANNED |'), ''].join('\n');
const sections = codes => codes.map(code => '### ' + code + ' — Work on ' + code + '\n**Status:** PLANNED\n').join('\n');
function setup(t, layout = table, codes = ['TEST-1', 'TEST-2', 'TEST-3']) {
  const cwd = project(t);
  write(cwd, '.compose/compose.json', { workspaceId: 'sample', paths: { roadmap: 'ROADMAP.md', features: 'docs/features' }, capabilities: { guard: false } });
  put(cwd, 'ROADMAP.md', layout(codes));
  for (const code of codes) record(cwd, code);
  return cwd;
}

for (const [name, layout, codes] of [
  ['section headings', sections],
  ['record wording in a table', table],
  ['record wording under headings', sections],
  ['record wording with filed status', sections],
  ['different table order', table, ['TEST-2', 'TEST-1', 'TEST-3']],
  ['a follow-up filed during the sweep', table],
]) {
  test('Build all continues across real completion rewrites with ' + name, async t => {
    const cwd = setup(t, layout, codes);
    if (name.startsWith('record wording')) {
      for (const code of ['TEST-1', 'TEST-2', 'TEST-3']) record(cwd, code, {
        description: 'Longer **description** of ' + code, status: code === 'TEST-2' ? 'IN_PROGRESS' : 'PLANNED',
        phase: 'Now', ...(name.endsWith('filed status') && { source: 'roadmap-narrative' }),
      });
    }
    const { features, revisions } = buildAllPayload(planBuildAll({ cwd }));
    const accepted = planBuildAll({ cwd, features, revisions });
    assert.deepEqual(buildAllPayload(accepted), { mode: 'all', features, revisions });
    assert.equal(features.length, 3);
    const built = new Map();
    for (const [i, code] of features.entries()) {
      assert.equal(openPrerequisites({ cwd, code, built, sweep: accepted.sweep, requireOpen: true, sourceRevision: revisions[i] }), null, code);
      if (!i && name.startsWith('a follow-up')) record(cwd, 'EXTRA-1', { depends_on: [code] });
      put(cwd, 'app/' + code, 'test result\n');
      git(cwd, 'add', 'app/' + code);
      git(cwd, 'commit', '-qm', 'Complete ' + code);
      const result = await completionGate({ workspaceRoot: cwd, featureCode: code, commitSha: git(cwd, 'rev-parse', 'HEAD'), testsPass: true });
      assert.equal(result.ok, true, result.reason);
      assert.equal(JSON.parse(readFileSync(join(cwd, 'docs/features', code, 'feature.json'))).status, 'COMPLETE');
      built.set(code, 'PLANNED');
    }
    assert.equal(built.size, 3);
    assert.equal(built.has('EXTRA-1'), false);
  });
}

test('single review survives date, position and unrelated policy changes but binds scope and content', t => {
  const cwd = setup(t);
  const check = (sourceRevision) => checkBuildStart({ cwd, code: 'TEST-1', evidence: true, sourceRevision });
  const { sourceRevision } = check();
  assert.ok(sourceRevision);
  record(cwd, 'TEST-1', { updated: '2026-12-29' });
  assert.equal(check(sourceRevision).ok, true, 'date');
  put(cwd, 'ROADMAP.md', table(['TEST-3', 'TEST-1', 'TEST-2']));
  assert.equal(check(sourceRevision).ok, true, 'position');
  record(cwd, 'TEST-2', { depends_on: ['TEST-3'] });
  assert.equal(check(sourceRevision).ok, true, 'unrelated policy');
  record(cwd, 'TEST-1', { description: 'Different work' });
  assert.equal(check(sourceRevision).status, 409);
  rmSync(join(cwd, '.compose/compose.json'));
  assert.match(check().error, /compose init/i);
  assert.match(check(sourceRevision).error, /compose init/i);
});

test('loose items with no roadmap or feature folder remain bound to one project', t => {
  const one = setup(t), two = setup(t);
  for (const cwd of [one, two]) rmSync(join(cwd, 'ROADMAP.md'));
  const opts = { code: 'LOOSE-1', item: { id: 'LOOSE-1', title: 'Try one idea' }, evidence: true };
  const { sourceRevision } = checkBuildStart({ cwd: one, ...opts });
  assert.ok(sourceRevision);
  assert.equal(checkBuildStart({ cwd: one, ...opts, sourceRevision }).ok, true);
  assert.equal(checkBuildStart({ cwd: two, ...opts, sourceRevision }).status, 409);
});


test('an order-only confirmation keeps the chain it showed until the first start', t => {
  const cwd = setup(t);
  const before = planBuildAll({ cwd });
  assert.equal(before.policy, 'legacy-order');
  const confirmed = buildAllPayload(before);
  const check = () => planBuildAll({ cwd, ...confirmed }).order.map(row => row.code);
  const first = () => openPrerequisites({ cwd, code: confirmed.features[0], sourceRevision: confirmed.revisions[0],
    sweep: before.sweep, requireOpen: true });
  assert.equal(first(), null);
  for (const rows of [confirmed.features.toReversed(), ['EXTRA-1', ...confirmed.features]]) {
    put(cwd, 'ROADMAP.md', table(rows));
    assert.deepEqual(check(), []);
    assert.match(first(), /changed.*review/i);
  }
  put(cwd, 'ROADMAP.md', table(confirmed.features));
  assert.deepEqual(check(), confirmed.features);
  record(cwd, 'TEST-3', { depends_on: ['TEST-2'] });
  assert.deepEqual(check(), [], 'an implicit chain cannot silently become independent starts');
  assert.match(first(), /changed.*review/i);
});

test('a new displayed status needs confirmation even when the underlying record did not change', t => {
  const cwd = setup(t);
  const before = planBuildAll({ cwd });
  const confirmed = buildAllPayload(before);
  const start = () => openPrerequisites({ cwd, code: 'TEST-2', sourceRevision: confirmed.revisions[1],
    sweep: before.sweep, requireOpen: true });
  const original = table(confirmed.features);
  put(cwd, 'ROADMAP.md', original.replace('Work on TEST-2 | PLANNED', 'Work on TEST-2 | IN_PROGRESS'));
  const changed = planBuildAll({ cwd, ...confirmed });
  assert.deepEqual(changed.leftOut.map(row => row.code), ['TEST-2']);
  assert.match(changed.leftOut[0].why, /changed.*review/i);
  assert.match(start(), /changed.*review/i);
  put(cwd, 'ROADMAP.md', original);
  assert.deepEqual(planBuildAll({ cwd, ...confirmed }).leftOut, []);
  assert.equal(start(), null);
});

test('only an active batch may keep going on row wording and only with its reviewed record', t => {
  const cwd = setup(t);
  record(cwd, 'TEST-2', { description: 'Text from the record' });
  const before = planBuildAll({ cwd });
  const confirmed = buildAllPayload(before);
  const check = (built = new Map()) => openPrerequisites({ cwd, code: 'TEST-2', built,
    sourceRevision: confirmed.revisions[1], sweep: before.sweep, requireOpen: true });
  const putText = text => put(cwd, 'ROADMAP.md', table(confirmed.features).replace('Work on TEST-2', text));
  putText('Text from the record');
  assert.match(check(), /changed.*review/i, 'no exception before completing a build');
  assert.deepEqual(planBuildAll({ cwd, ...confirmed }).order.map(row => row.code), ['TEST-1', 'TEST-3']);
  record(cwd, 'TEST-1', { status: 'COMPLETE' });
  const built = new Map([['TEST-1', 'PLANNED']]);
  assert.equal(check(built), null);
  putText('Another requirement');
  assert.equal(check(built), null, 'a label edit cannot change the accepted task');
  assert.match(check(), /changed.*review/i, 'a new start cannot reuse that confirmation');
  put(cwd, 'docs/features/TEST-2/plan.md', 'A new plan');
  assert.match(check(built), /changed.*review/i);
  rmSync(join(cwd, 'docs/features/TEST-2/plan.md'));
  assert.equal(check(built), null);
  record(cwd, 'TEST-2', { description: 'Another requirement' });
  assert.match(check(built), /changed.*review/i, 'a newly matching record is not the approved one');
  record(cwd, 'TEST-2', { description: 'Text from the record' });
  putText('Text from the record');
  put(cwd, 'docs/features/TEST-2/plan.md', 'Changed plan');
  assert.match(check(built), /changed.*review/i);
});

test('independent branches keep the reviewed order, without waiving an omitted prerequisite', t => {
  const cwd = setup(t);
  record(cwd, 'TEST-3', { depends_on: ['TEST-1'] });
  const confirmed = buildAllPayload(planBuildAll({ cwd }));
  assert.deepEqual(confirmed.features, ['TEST-1', 'TEST-2', 'TEST-3']);
  put(cwd, 'ROADMAP.md', table(confirmed.features.toReversed()));
  assert.deepEqual(planBuildAll({ cwd }).order.map(row => row.code), ['TEST-2', 'TEST-1', 'TEST-3']);
  assert.deepEqual(buildAllPayload(planBuildAll({ cwd, ...confirmed })), confirmed);
  const partial = planBuildAll({ cwd, features: confirmed.features.slice(1), revisions: confirmed.revisions.slice(1) });
  assert.deepEqual(partial.order.map(row => row.code), ['TEST-2']);
  assert.deepEqual(partial.held.get('TEST-3').waitsFor, ['TEST-1']);
});

test('refresh never replaces the evidence of an already completed prerequisite', t => {
  const cwd = setup(t);
  record(cwd, 'TEST-3', { depends_on: ['TEST-2'] });
  record(cwd, 'TEST-2', { status: 'COMPLETE', description: 'Published notes' });
  const plan = planBuildAll({ cwd });
  const { features, revisions } = buildAllPayload(plan);
  assert.deepEqual(features, ['TEST-1', 'TEST-3']);
  const check = () => openPrerequisites({ cwd, code: 'TEST-3', requireOpen: true, sweep: plan.sweep,
    built: new Map([['TEST-1', 'PLANNED']]), sourceRevision: revisions[1] });
  record(cwd, 'TEST-1', { status: 'COMPLETE' });
  put(cwd, 'ROADMAP.md', table(['TEST-1', 'TEST-2', 'TEST-3']).replace('Work on TEST-2 | PLANNED', 'Published notes | COMPLETE'));
  assert.equal(check(), null);
  record(cwd, 'TEST-2', { status: 'COMPLETE', description: 'Revised notes' });
  assert.match(check(), /changed.*review/i);
  record(cwd, 'TEST-2', { status: 'PARKED', description: 'Published notes' });
  assert.match(check(), /parked/i);
});
