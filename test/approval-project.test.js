// Real project receipts and private Git copies. No workflow or human decision is started.
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { rmSync, symlinkSync, renameSync } from 'node:fs';
import { fixtureWork, project, put } from './helpers/build-work.js';
import { checkpoint } from '../lib/build-work/record.js';
import { bindWork } from '../lib/build-work/runtime.js';
import { openByRun } from '../server/gate-by-run.js';
import { stratumGateRows } from '../src/components/cockpit/notify/gatePublishers.js';
import { waitingApprovals } from '../src/components/cockpit/notify/notifyLogic.js';

function check(root, path, runId, chosen = root) {
  const input = { runId, stepId: 'pause', round: 1, project: { root: path, name: 'repo' } };
  const [gate] = openByRun([input], root);
  assert.equal(gate.project.root, path, 'the run still opens its original project');
  // A switch rereads the same gate through the new workspace. Never trust
  // a previous page's attribution, even when supplied in the engine row.
  const list = chosen === root ? [gate] : openByRun([gate], chosen);
  if (chosen !== root) assert.equal(list[0].approvalProject.placement, 'elsewhere');
  const { rows } = stratumGateRows(list);
  return waitingApprovals({ rows, workspace: { root: chosen, id: 'test' } });
}

for (const mode of ['feature', 'gsd']) {
  test(mode + ' gate belongs to the project recorded for its private copy, without a Compose twin', t => {
    const root = project(t);
    const elsewhere = project(t);
    const work = fixtureWork(t, root, 'TEST-RUN-1', mode);
    const id = 'test-count-' + mode + '-' + work.id;
    bindWork(work, id, 'test-start');
    assert.equal(check(root, work.cwd, id).rows.length, 1);
    assert.equal(check(root, work.cwd, id, elsewhere).rows.length, 0);
    assert.equal(check(elsewhere, work.cwd, id).rows.length, 0);
    assert.equal(check(root, work.cwd, id + '-other').rows.length, 0);
    assert.equal(check(root, join(work.cwd, 'app'), id).rows.length, 0);
    checkpoint(work, 'removed');
    assert.equal(check(root, work.cwd, id).rows.length, 0);
  });
}
test('ambiguous private identities and changed run folders do not become personal approvals', t => {
  const root = project(t);
  const first = fixtureWork(t, root, 'TEST-A');
  const second = fixtureWork(t, root, 'TEST-B');
  const id = 'test-many-' + first.id;
  bindWork(first, id, 'a');
  bindWork(second, id, 'b');
  assert.equal(check(root, first.cwd, id).rows.length, 0);
  assert.equal(check(root, second.cwd, id).rows.length, 0);
});
test('recorded folder aliases can be confirmed locally without using a project name', t => {
  const root = project(t), other = project(t);
  const alias = join(other, 'alias');
  symlinkSync(root, alias, 'dir');
  assert.equal(check(root, alias, 'test-alias').rows.length, 1);
  assert.equal(check(root, other, 'test-alias').rows.length, 0);
});

test('a receipt without its private copy marker cannot place a build in the project', t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  const id = 'test-unowned-' + work.id;
  bindWork(work, id, 'test-start');
  assert.equal(check(root, work.cwd, id).rows.length, 1);
  rmSync(join(dirname(work.root), 'owner.json'));
  assert.equal(check(root, work.cwd, id).rows.length, 0);
});

test('ambiguous paths and unconfirmed project hints never supply an attribution', t => {
  const root = project(t), other = project(t);
  const input = { runId: 'test-scope', stepId: 'review', project: { root: other } };
  const [outside, ambiguous] = openByRun([
    { ...input, approvalProject: { root, kind: 'build' } },
    { ...input, project: { root: root + '/app/..' } },
  ], root);
  assert.deepEqual(outside.approvalProject, { placement: 'elsewhere', kind: 'folder' });
  assert.deepEqual(ambiguous.approvalProject, { placement: 'unverified' });
  const { rows } = stratumGateRows([{ ...input, approvalProject: { root, kind: 'unknown' } }]);
  assert.deepEqual(rows[0].approvalProject, { placement: 'unverified' });
  assert.equal(waitingApprovals({ rows, workspace: { root, id: 'test' } }).other.length, 1);
});

test('damaged receipts leave gates visible and warn once per list without sharing paths', t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  for (const id of ['first', 'second']) put(root, '.compose/data/build-work/' + id + '.json', 'test-damaged');
  const gates = ['a', 'b'].map(runId => ({ runId, stepId: 'review', project: { root: work.cwd } }));
  const warnings = [];
  const warn = console.warn;
  try {
    console.warn = (...args) => warnings.push(args.join(' '));
    assert.deepEqual(openByRun(gates, root), gates.map(gate => ({
      ...gate, approvalProject: { placement: 'unverified' },
    })));
  } finally { console.warn = warn; }
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /build/i);
  assert.ok(!warnings[0].includes(root) && !warnings[0].includes('test-damaged'));
});

test('a link into a module belongs to the parent, a link from the parent out does not', t => {
  const parent = project(t), other = project(t);
  const inbound = join(other, 'linked-in');
  const outbound = join(parent, 'linked-out');
  symlinkSync(join(parent, 'app'), inbound, 'dir');
  symlinkSync(other, outbound, 'dir');
  assert.equal(check(parent, inbound, 'test-in').rows.length, 1);
  assert.equal(check(parent, outbound, 'test-out').other[0].placement, 'elsewhere');
});

test('an owner that moved is not adopted by the new folder containing its records', t => {
  const root = project(t), next = project(t);
  const work = fixtureWork(t, root);
  bindWork(work, 'test-moved', 'test-start');
  const newRoot = join(next, 'moved');
  renameSync(root, newRoot);
  const result = check(newRoot, work.cwd, 'test-moved');
  assert.equal(result.rows.length, 0);
  assert.equal(result.other[0].placement, 'unknown');
});
