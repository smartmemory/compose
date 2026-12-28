/**
 * Real-use notes N1-N7 of COMP-PLAN-RECORD-BUILD-1 (ops units/COMP-PLAN-RECORD-BUILD-1/real-use-notes.md,
 * frozen 2026-12-01), driven through lib/work-plan-cli.js as a child process with the JSON an ops tool sends, read back
 * with `show --json`, each expected value checked in plain code.
 *
 * WORK_PLAN_REAL_USE_ROOT: parent dir for the temp workspace roots (default: the OS temp dir).
 * WORK_PLAN_REAL_USE_EVIDENCE: when set, every CLI call's request and output is appended there as JSON lines.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'work-plan-cli.js');
const PARENT = process.env.WORK_PLAN_REAL_USE_ROOT || tmpdir();
const EVIDENCE = process.env.WORK_PLAN_REAL_USE_EVIDENCE;

function cli(note, root, args, input) {
  const r = spawnSync(process.execPath, [CLI, ...args, '--root', root], { input, encoding: 'utf8' });
  if (EVIDENCE) appendFileSync(EVIDENCE, `${JSON.stringify({ note, args, input: input ? input.trim().split('\n').map((l) => JSON.parse(l)) : null, exit: r.status, stdout: r.stdout.trim(), stderr: r.stderr.trim() })}\n`);
  return r;
}
const send = (note, root, reqs) => {
  const r = cli(note, root, ['change', '-'], reqs.map((x) => JSON.stringify(x)).join('\n') + '\n');
  return { exit: r.status, results: r.stdout.trim().split('\n').map((l) => JSON.parse(l)) };
};
const show = (note, root, id) => JSON.parse(cli(note, root, ['show', id, '--json']).stdout);
const bytes = (root, slug) => { try { return statSync(join(root, '.compose', 'data', 'work-plans', `${slug}.jsonl`)).size; } catch { return 0; } };
const fresh = () => mkdtempSync(join(PARENT, 'wp-'));
const kinds = (v) => Object.fromEntries(v.steps.map((s) => [s.step, s.state_kind]));
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

const N1 = {
  op: 'create', plan_id: 'DEMO-PLAN-1/chain', unit: 'DEMO-PLAN-1', by: 'main-coord', reason: 'new chain for DEMO-PLAN-1',
  steps: [
    { step: 'author', depends_on: [], state: 'DONE', artifact: 'abc1234' },
    { step: 'review', depends_on: ['author'], state: 'RUNNING' },
    { step: 'land', depends_on: ['review'], state: 'WAITING ON review' },
  ],
};
const P1 = 'DEMO-PLAN-1/chain';
const S1 = 'DEMO-PLAN-1__chain';

test('N1 three steps: one done, one running, one blocked on it', (t) => {
  const root = fresh(); t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(send('N1', root, [N1]).results[0].status, 'accepted');
  const v = show('N1', root, P1);
  assert.deepEqual(v.steps.map((s) => s.step), ['author', 'review', 'land']);
  assert.deepEqual(v.steps.map((s) => s.depends_on), [[], ['author'], ['review']]);
  assert.deepEqual(v.steps.map((s) => s.state), ['DONE', 'RUNNING', 'WAITING ON review']);
  assert.deepEqual(kinds(v), { author: 'done', review: 'running', land: 'waiting' });
  assert.equal(v.steps[0].artifact, 'abc1234');
  assert.deepEqual(v.ready, []);
  assert.deepEqual(v.blocked, [{ step: 'land', waiting_on: ['review'] }]);
  assert.equal(v.log.length, 1);
  assert.equal(v.log[0].summary, 'plan created with 3 steps');
  assert.equal(v.log[0].by, 'main-coord');
  assert.match(v.log[0].ts, ISO);
  assert.equal(v.version, 1);
  assert.equal(v.unit, 'DEMO-PLAN-1');
});

test('N2 the running step finishes', (t) => {
  const root = fresh(); t.after(() => rmSync(root, { recursive: true, force: true }));
  send('N2', root, [N1]);
  const r = send('N2', root, [{ op: 'set_state', plan_id: P1, base_version: 1, by: 'plan-runner', reason: 'review CLEAN', step: 'review', state: 'DONE' }]);
  assert.equal(r.results[0].status, 'accepted');
  const v = show('N2', root, P1);
  assert.equal(kinds(v).review, 'done');
  assert.deepEqual(v.ready, ['land']);
  assert.deepEqual(v.blocked, []);
  assert.equal(v.version, 2);
  const last = v.log.at(-1);
  assert.deepEqual(last.effect, { step: 'review', from: 'RUNNING', to: 'DONE' });
  assert.equal(last.summary, '`review`: RUNNING -> DONE');
  assert.equal(last.by, 'plan-runner');
  assert.equal(last.reason, 'review CLEAN');
  assert.match(last.ts, ISO);
  assert.equal(v.steps.find((s) => s.step === 'land').state, 'WAITING ON review');
});

test('N3 remove: refused while it runs, allowed before it starts', (t) => {
  const root = fresh(); t.after(() => rmSync(root, { recursive: true, force: true }));
  send('N3', root, [N1]);
  const before = bytes(root, S1);
  const no = send('N3', root, [{ op: 'remove_step', plan_id: P1, base_version: 1, by: 'main-coord', reason: 'not needed', step: 'review' }]);
  assert.equal(no.results[0].status, 'refused');
  assert.equal(no.results[0].reason, 'review is running; stop it first');
  assert.equal(bytes(root, S1), before, 'refusal wrote nothing');
  assert.equal(show('N3', root, P1).version, 1);
  assert.equal(show('N3', root, P1).log.length, 1);
  const yes = send('N3', root, [{ op: 'remove_step', plan_id: P1, base_version: 1, by: 'main-coord', reason: 'folded into next train', step: 'land' }]);
  assert.equal(yes.results[0].status, 'accepted');
  const v = show('N3', root, P1);
  assert.equal(v.steps.length, 2);
  const last = v.log.at(-1);
  assert.equal(last.op, 'remove_step');
  assert.equal(last.step, 'land');
  assert.equal(last.by, 'main-coord');
  assert.equal(last.reason, 'folded into next train');
  assert.deepEqual(last.effect.removed, { step: 'land', depends_on: ['review'], state: 'WAITING ON review' });
});

test('N4 reorder: land-4 moves ahead of land-2', (t) => {
  const root = fresh(); t.after(() => rmSync(root, { recursive: true, force: true }));
  const P = 'DEMO-PLAN-2/lands';
  send('N4', root, [{ op: 'create', plan_id: P, unit: 'DEMO-PLAN-2', by: 'main-coord', reason: 'four lands in a line', steps: [
    { step: 'land-1', depends_on: [], state: 'RUNNING' },
    { step: 'land-2', depends_on: ['land-1'], state: 'WAITING ON land-1' },
    { step: 'land-3', depends_on: ['land-2'], state: 'WAITING ON land-2' },
    { step: 'land-4', depends_on: ['land-3'], state: 'WAITING ON land-3' },
  ] }]);
  const quote = 'move land 4 ahead of land 2';
  const r = send('N4', root, [{ op: 'set_depends_on', plan_id: P, base_version: 1, by: 'owner-chat for owner', reason: 'owner reorder', owner_quote: quote,
    changes: [{ step: 'land-4', depends_on: ['land-1'] }, { step: 'land-2', depends_on: ['land-4'] }] }]);
  assert.equal(r.results[0].status, 'accepted');
  const v = show('N4', root, P);
  assert.deepEqual(v.order, ['land-1', 'land-4', 'land-2', 'land-3']);
  const dep = Object.fromEntries(v.steps.map((s) => [s.step, s.depends_on]));
  assert.deepEqual(dep['land-4'], ['land-1']);
  assert.deepEqual(dep['land-2'], ['land-4']);
  assert.deepEqual(dep['land-3'], ['land-2']);
  assert.equal(v.steps.find((s) => s.step === 'land-1').state, 'RUNNING');
  assert.equal(v.log.length, 2);
  const last = v.log.at(-1);
  assert.deepEqual(last.effect.changes, [
    { step: 'land-4', before: ['land-3'], after: ['land-1'] },
    { step: 'land-2', before: ['land-1'], after: ['land-4'] },
  ]);
  assert.equal(last.by, 'owner-chat for owner');
  assert.equal(last.owner_quote, quote);
  assert.match(last.ts, ISO);
});

test('N5 hold everything but the release steps, then release', (t) => {
  const root = fresh(); t.after(() => rmSync(root, { recursive: true, force: true }));
  const P = 'DEMO-PLAN-3/train';
  send('N5', root, [{ op: 'create', plan_id: P, unit: 'DEMO-PLAN-3', by: 'main-coord', reason: 'release train', steps: [
    { step: 'fix-a', depends_on: [], state: 'READY' },
    { step: 'fix-b', depends_on: [], state: 'READY' },
    { step: 'docs', depends_on: ['fix-a'], state: 'WAITING ON fix-a' },
    { step: 'release-cut', depends_on: [], state: 'READY' },
    { step: 'release-pypi', depends_on: [], state: 'READY' },
  ] }]);
  const names = show('N5', root, P).steps.map((s) => s.step).filter((n) => !n.startsWith('release-'));
  const reason = 'owner: release only tonight';
  assert.equal(send('N5', root, [{ op: 'hold', plan_id: P, base_version: 1, by: 'owner-chat for owner', reason, steps: names }]).results[0].status, 'accepted');
  let v = show('N5', root, P);
  for (const n of ['fix-a', 'fix-b', 'docs']) {
    const s = v.steps.find((x) => x.step === n);
    assert.equal(s.state_kind, 'held');
    assert.equal(s.state, `HELD ${reason}`);
  }
  assert.deepEqual(v.ready, ['release-cut', 'release-pypi']);
  assert.equal(v.steps.length, 5);
  assert.equal(send('N5', root, [{ op: 'release', plan_id: P, base_version: 2, by: 'owner-chat for owner', reason: 'owner: go', steps: names }]).results[0].status, 'accepted');
  v = show('N5', root, P);
  const st = Object.fromEntries(v.steps.map((s) => [s.step, s.state]));
  assert.equal(st['fix-a'], 'READY');
  assert.equal(st['fix-b'], 'READY');
  assert.equal(st.docs, 'WAITING ON fix-a');
  assert.deepEqual(v.log.slice(1).map((r) => r.op), ['hold', 'release']);
  assert.deepEqual(v.log[1].effect.held.map((h) => h.step), ['fix-a', 'fix-b', 'docs']);
  assert.deepEqual(v.log[2].effect.released.map((h) => h.step), ['fix-a', 'fix-b', 'docs']);
});

test('N6 a change that would make a loop is refused', (t) => {
  const root = fresh(); t.after(() => rmSync(root, { recursive: true, force: true }));
  send('N6', root, [N1]);
  const before = bytes(root, S1);
  const r = send('N6', root, [{ op: 'set_depends_on', plan_id: P1, base_version: 1, by: 'someone', reason: 'try a loop', changes: [{ step: 'author', depends_on: ['land'] }] }]);
  assert.equal(r.results[0].status, 'refused');
  assert.equal(r.results[0].reason, 'cycle: author -> land -> review -> author');
  assert.equal(r.exit, 2);
  assert.equal(bytes(root, S1), before);
  const v = show('N6', root, P1);
  assert.equal(v.version, 1);
  assert.equal(v.log.length, 1);
});

test('N7 two writers at once: no lost edit', (t) => {
  const root = fresh(); t.after(() => rmSync(root, { recursive: true, force: true }));
  send('N7', root, [N1]);
  const seen = show('N7', root, P1).version;
  assert.equal(seen, 1);
  const x = send('N7', root, [{ op: 'set_state', plan_id: P1, base_version: seen, by: 'tool-x', reason: 'review CLEAN', step: 'review', state: 'DONE' }]);
  assert.deepEqual([x.results[0].status, x.results[0].version], ['accepted', 2]);
  const yReq = { op: 'add_step', plan_id: P1, base_version: seen, by: 'tool-y', reason: 'deploy after land', step: { step: 'deploy', depends_on: ['land'], state: 'WAITING ON land' } };
  const before = bytes(root, S1);
  const y = send('N7', root, [yReq]);
  assert.equal(y.results[0].status, 'refused');
  assert.equal(y.results[0].reason, 'plan is at version 2, you sent 1');
  assert.equal(bytes(root, S1), before);
  const again = send('N7', root, [{ ...yReq, base_version: show('N7', root, P1).version }]);
  assert.deepEqual([again.results[0].status, again.results[0].version], ['accepted', 3]);
  const v = show('N7', root, P1);
  assert.equal(kinds(v).review, 'done');
  assert.ok(v.steps.some((s) => s.step === 'deploy'));
  assert.equal(v.version, 3);
  assert.deepEqual(v.log.map((r) => r.reason), ['new chain for DEMO-PLAN-1', 'review CLEAN', 'deploy after land']);
});
