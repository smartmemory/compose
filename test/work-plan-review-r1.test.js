/**
 * Real-use probes for the five pre-land review findings of COMP-PLAN-RECORD-BUILD-1 (smart-memory-ops
 * units/COMP-PLAN-RECORD-BUILD-1/review-prelaunch.md), written red before the fix round 1 change. Each probe drives
 * lib/work-plan-cli.js as a child process with the JSON an ops tool sends and reads back with `show --json`.
 * F5 (plan identity) lives in smart-memory-ops claude/scripts/tests/test_plan_dag.py.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as wp from '../lib/work-plan.js';

const MAX_STEPS = wp.MAX_STEPS ?? 1000; // the bound (fix round 1); the fallback only served the red run before it existed
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'work-plan-cli.js');
const P = 'U-R1/cut';
const FILE = 'U-R1__cut.jsonl';
const SRC = (sha) => ({ file: 'units/U-R1/cut.md', line: 3, sha256: sha });
const SHA = (c) => c.repeat(64);

function fresh(t) {
  const root = mkdtempSync(join(tmpdir(), 'wp-r1-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function send(root, reqs) {
  const r = spawnSync(process.execPath, [CLI, 'change', '-', '--root', root], { input: reqs.map((x) => JSON.stringify(x)).join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 28 });
  return { exit: r.status, stderr: r.stderr, results: r.stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}
function show(root, id = P) {
  const r = spawnSync(process.execPath, [CLI, 'show', id, '--root', root, '--json'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return { exit: r.status, stderr: r.stderr, view: r.status === 0 ? JSON.parse(r.stdout) : null };
}
const storeBytes = (root, file = FILE) => { try { return readFileSync(join(root, '.compose', 'data', 'work-plans', file), 'utf8'); } catch { return ''; } };
const why = 'probe (fix round 1)';
const imp = (steps, sha, extra = {}) => ({ op: 'import', plan_id: P, unit: 'U-R1', by: 'plan_dag-import', reason: 'table import', steps, source: SRC(sha), ...extra });

// ---------------------------------------------------------------- F1 HIGH: import goes through the guarded write path

test('F1a a re-import that would drop another writer\'s edit is refused, store unchanged', (t) => {
  const root = fresh(t);
  const t1 = [{ step: 'a', depends_on: [], state: 'READY' }, { step: 'b', depends_on: ['a'], state: 'READY' }];
  assert.equal(send(root, [imp(t1, SHA('1'))]).results[0].status, 'accepted');
  const y = send(root, [{ op: 'add_step', plan_id: P, base_version: 1, by: 'tool-y', reason: why, step: { step: 'deploy', depends_on: ['b'], state: 'WAITING ON b' } }]);
  assert.deepEqual([y.results[0].status, y.results[0].version], ['accepted', 2]);
  const before = storeBytes(root);
  const t2 = [{ step: 'a', depends_on: [], state: 'READY' }, { step: 'b', depends_on: [], state: 'READY' }];
  const r = send(root, [imp(t2, SHA('2'), { base_version: 2 })]).results[0];
  assert.equal(r.status, 'refused');
  assert.match(r.reason, /changed since its last table import/);
  assert.equal(storeBytes(root), before, 'refusal wrote nothing');
  assert.ok(show(root).view.steps.some((s) => s.step === 'deploy'), 'tool-y\'s step is still there');
});

test('F1b a replacement import with no expected version, or a stale one, is refused', (t) => {
  const root = fresh(t);
  const t1 = [{ step: 'a', depends_on: [], state: 'READY' }];
  send(root, [imp(t1, SHA('1'))]);
  const before = storeBytes(root);
  const t2 = [{ step: 'a', depends_on: [], state: 'READY' }, { step: 'b', depends_on: [], state: 'READY' }];
  const none = send(root, [imp(t2, SHA('2'))]).results[0];
  assert.equal(none.status, 'refused');
  assert.match(none.reason, /needs base_version/);
  const stale = send(root, [imp(t2, SHA('2'), { base_version: 0 })]).results[0];
  assert.deepEqual([stale.status, stale.reason], ['refused', 'plan is at version 1, you sent 0']);
  assert.equal(storeBytes(root), before);
  const ok = send(root, [imp(t2, SHA('2'), { base_version: 1 })]).results[0];
  assert.deepEqual([ok.status, ok.version, ok.summary], ['accepted', 2, 'imported from table: +1 -0 ~0']);
});

test('F1c import cannot remove a done step, rewrite it, or re-point a running one', (t) => {
  const root = fresh(t);
  const t1 = [{ step: 'a', depends_on: [], state: 'DONE' }, { step: 'b', depends_on: ['a'], state: 'RUNNING' }, { step: 'c', depends_on: [], state: 'READY' }];
  send(root, [imp(t1, SHA('1'))]);
  const before = storeBytes(root);
  const cases = [
    [[t1[1], t1[2]].map((s) => ({ ...s, depends_on: [] })), /a is done; a done step stays/],
    [[{ ...t1[0], state: 'READY' }, t1[1], t1[2]], /a is done; a done step stays/],
    [[t1[0], { ...t1[1], depends_on: ['a', 'c'] }, t1[2]], /b is running; its dependencies are fixed/],
    [[t1[0], t1[2]], /b is running; stop it first/],
  ];
  for (const [steps, want] of cases) {
    const r = send(root, [imp(steps, SHA('2'), { base_version: 1 })]).results[0];
    assert.equal(r.status, 'refused', String(want));
    assert.match(r.reason, want);
    assert.equal(storeBytes(root), before, String(want));
  }
  // An otherwise valid replacement is still recorded (reimport): the running step finishes, a ready step is removed.
  const ok = send(root, [imp([t1[0], { ...t1[1], state: 'DONE' }], SHA('3'), { base_version: 1 })]).results[0];
  assert.deepEqual([ok.status, ok.version, ok.summary], ['accepted', 2, 'imported from table: +0 -1 ~1']);
});

test('F1d a prose edit (new file sha, same table) is unchanged even after a record edit', (t) => {
  const root = fresh(t);
  const t1 = [{ step: 'a', depends_on: [], state: 'READY' }, { step: 'b', depends_on: ['a'], state: 'WAITING ON a' }];
  send(root, [imp(t1, SHA('1'))]);
  send(root, [{ op: 'set_state', plan_id: P, base_version: 1, by: 'plan-runner', reason: why, step: 'a', state: 'RUNNING' }]);
  const before = storeBytes(root);
  const r = send(root, [imp(t1, SHA('9'), { base_version: 2 })]).results[0];
  assert.deepEqual([r.status, r.version], ['unchanged', 2]);
  assert.equal(storeBytes(root), before);
  assert.equal(show(root).view.steps[0].state, 'RUNNING', 'the record edit stands');
});

// ---------------------------------------------------------------- F2: duplicate step names, every write door

test('F2 duplicate step names are refused by create and import, store bytes unchanged', (t) => {
  const root = fresh(t);
  const dup = [{ step: 'a', depends_on: [], state: 'DONE' }, { step: 'a', depends_on: [], state: 'READY' }];
  const c = send(root, [{ op: 'create', plan_id: P, by: 's2-coord', reason: why, steps: dup }]).results[0];
  assert.equal(c.status, 'refused');
  assert.match(c.reason, /duplicate step `a`/);
  assert.equal(storeBytes(root), '');
  const i = send(root, [imp(dup, SHA('1'))]).results[0];
  assert.equal(i.status, 'refused');
  assert.match(i.reason, /duplicate step `a`/);
  assert.equal(storeBytes(root), '');
  send(root, [imp([{ step: 'a', depends_on: [], state: 'READY' }], SHA('1'))]);
  const before = storeBytes(root);
  const i2 = send(root, [imp([...dup.slice(1), { step: 'a', depends_on: [], state: 'RUNNING' }], SHA('2'), { base_version: 1 })]).results[0];
  assert.equal(i2.status, 'refused');
  assert.match(i2.reason, /duplicate step `a`/);
  assert.equal(storeBytes(root), before);
});

// ---------------------------------------------------------------- F3: size bound before writing, deep chains read

const chain = (n) => Array.from({ length: n }, (_, i) => ({ step: `s${i}`, depends_on: i ? [`s${i - 1}`] : [], state: 'READY' }));

test('F3a a table over the bound is refused through create, import and add_step; nothing written', (t) => {
  const root = fresh(t);
  const big = chain(5000);
  for (const req of [{ op: 'create', plan_id: P, by: 's2-coord', reason: why, steps: big }, imp(big, SHA('1'))]) {
    const r = send(root, [req]);
    assert.equal(r.results[0].status, 'invalid', req.op);
    assert.match(r.results[0].errors.join(' '), new RegExp(`must NOT have more than ${MAX_STEPS} items`), req.op);
    assert.equal(storeBytes(root), '', req.op);
  }
  assert.equal(send(root, [imp(chain(MAX_STEPS), SHA('1'))]).results[0].status, 'accepted');
  const before = storeBytes(root);
  const add = send(root, [{ op: 'add_step', plan_id: P, base_version: 1, by: 'tool', reason: why, step: { step: 'one-more', depends_on: [], state: 'READY' } }]).results[0];
  assert.equal(add.status, 'refused');
  assert.match(add.reason, new RegExp(`${MAX_STEPS + 1} steps, more than the ${MAX_STEPS} a plan holds`));
  assert.equal(storeBytes(root), before);
});

test('F3b a chain at the bound reads back with its full dependency order', (t) => {
  const root = fresh(t);
  assert.equal(send(root, [imp([...chain(MAX_STEPS)].reverse(), SHA('1'))]).results[0].status, 'accepted');
  const s = show(root);
  assert.equal(s.exit, 0, s.stderr);
  assert.deepEqual(s.view.order, chain(MAX_STEPS).map((x) => x.step));
  // dependencyOrder walks without recursion: a 5000-deep chain (the review's probe) orders instead of RangeError.
  assert.deepEqual(wp.dependencyOrder([...chain(5000)].reverse()).slice(0, 3), ['s0', 's1', 's2']);
});

// ---------------------------------------------------------------- F4: every mutating edit carries a why

test('F4 every op without a reason is invalid and writes nothing', (t) => {
  const root = fresh(t);
  send(root, [{ op: 'create', plan_id: P, by: 's2-coord', reason: why, steps: [{ step: 'a', depends_on: [], state: 'READY' }] }]);
  const before = storeBytes(root);
  const reqs = [
    { op: 'create', plan_id: 'U-R1/other', by: 's2-coord', steps: [{ step: 'a', depends_on: [], state: 'READY' }] },
    { op: 'import', plan_id: 'U-R1/other', by: 'plan_dag-import', steps: [{ step: 'a', depends_on: [], state: 'READY' }], source: SRC(SHA('1')) },
    { op: 'add_step', plan_id: P, base_version: 1, by: 't', step: { step: 'b', depends_on: [], state: 'READY' } },
    { op: 'set_state', plan_id: P, base_version: 1, by: 't', step: 'a', state: 'RUNNING' },
    { op: 'release', plan_id: P, base_version: 1, by: 't', steps: ['a'] },
    { op: 'set_state', plan_id: P, base_version: 1, by: 't', reason: '', step: 'a', state: 'RUNNING' },
    { op: 'set_state', plan_id: P, base_version: 1, by: 't', reason: '   ', step: 'a', state: 'RUNNING' },
  ];
  for (const req of reqs) {
    const r = send(root, [req]).results[0];
    assert.equal(r.status, 'invalid', `${req.op} ${JSON.stringify(req.reason)}`);
    assert.match(r.errors.join(' '), /reason/, req.op);
  }
  assert.equal(storeBytes(root), before);
  assert.equal(storeBytes(root, 'U-R1__other.jsonl'), '');
  assert.ok(show(root).view.log.every((rec) => typeof rec.reason === 'string' && rec.reason.trim()));
});
