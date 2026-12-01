/**
 * Fix round 2 probes for COMP-PLAN-RECORD-BUILD-1 (smart-memory-ops units/COMP-PLAN-RECORD-BUILD-1/review-fix-r1.md F1):
 * a RUNNING step keeps its started-step protection through every write door. RUNNING may only go to DONE; its
 * structural fields (step, depends_on, depends_on_notes, repo) are fixed; it cannot be removed or held. Written red
 * before the fix. Every refusal leaves the store bytes unchanged. Drives lib/work-plan-cli.js as a child process.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'work-plan-cli.js');
const P = 'U-R2/cut';
const FILE = 'U-R2__cut.jsonl';
const SHA = (c) => c.repeat(64);
const why = 'probe (fix round 2)';

function fresh(t) {
  const root = mkdtempSync(join(tmpdir(), 'wp-r2-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function send(root, req) {
  const r = spawnSync(process.execPath, [CLI, 'change', '-', '--root', root], { input: `${JSON.stringify(req)}\n`, encoding: 'utf8' });
  return JSON.parse(r.stdout.trim().split('\n')[0]);
}
function show(root) {
  const r = spawnSync(process.execPath, [CLI, 'show', P, '--root', root, '--json'], { encoding: 'utf8' });
  return JSON.parse(r.stdout);
}
const storeBytes = (root) => readFileSync(join(root, '.compose', 'data', 'work-plans', FILE), 'utf8');
const imp = (steps, sha, extra = {}) => ({ op: 'import', plan_id: P, unit: 'U-R2', by: 'plan_dag-import', reason: 'table import', steps, source: { file: 'units/U-R2/cut.md', line: 3, sha256: SHA(sha) }, ...extra });
const edit = (op, body, base = 1) => ({ op, plan_id: P, base_version: base, by: 'tool-y', reason: why, ...body });
const A = { step: 'a', depends_on: [], state: 'READY', repo: 'ops' };
const B = { step: 'b', depends_on: ['a'], state: 'RUNNING', repo: 'ops' };

function seed(t) {
  const root = fresh(t);
  assert.equal(send(root, imp([A, B], '1')).status, 'accepted');
  return { root, before: storeBytes(root) };
}
function refusedUnchanged(root, before, req, want) {
  const r = send(root, req);
  assert.equal(r.status, 'refused', `${req.op} ${String(want)}: ${JSON.stringify(r)}`);
  assert.match(r.reason, want);
  assert.equal(storeBytes(root), before, `${req.op} ${String(want)} wrote nothing`);
}

test('R2a the reviewer\'s sequence: an import cannot reset a running step, and then cannot remove it', (t) => {
  const { root, before } = seed(t);
  refusedUnchanged(root, before, imp([A, { ...B, state: 'READY' }], '2', { base_version: 1 }), /b is running; a running step only goes to DONE/);
  refusedUnchanged(root, before, imp([A], '3', { base_version: 1 }), /b is running; stop it first/);
  for (const state of ['WAITING ON a', 'HELD for a later look', 'FAILED run', 'something else']) {
    refusedUnchanged(root, before, imp([A, { ...B, state }], '4', { base_version: 1 }), /b is running; a running step only goes to DONE/);
  }
  const v = show(root);
  assert.deepEqual([v.version, v.steps.map((s) => [s.step, s.state_kind])], [1, [['a', 'ready'], ['b', 'running']]]);
});

test('R2b set_state cannot reset a running step; remove_step, set_depends_on and hold stay refused on it', (t) => {
  const { root, before } = seed(t);
  for (const state of ['READY', 'WAITING ON a', 'HELD for a later look', 'FAILED run']) {
    refusedUnchanged(root, before, edit('set_state', { step: 'b', state }), /b is running; a running step only goes to DONE/);
  }
  refusedUnchanged(root, before, edit('remove_step', { step: 'b' }), /b is running; stop it first/);
  refusedUnchanged(root, before, edit('set_depends_on', { changes: [{ step: 'b', depends_on: [] }] }), /b is running; its dependencies are fixed/);
  refusedUnchanged(root, before, edit('hold', { steps: ['b'], reason: 'for a later look' }), /b is running; only a step not started can be held/);
});

test('R2c a running step\'s structural fields are fixed through import (repo, notes, rename) and every other door', (t) => {
  const { root, before } = seed(t);
  refusedUnchanged(root, before, imp([A, { ...B, repo: 'other-repo' }], '2', { base_version: 1 }), /b is running; its repo is fixed/);
  refusedUnchanged(root, before, imp([A, { ...B, repo: undefined }], '2', { base_version: 1 }), /b is running; its repo is fixed/);
  refusedUnchanged(root, before, imp([A, { ...B, depends_on_notes: { a: 'met' } }], '3', { base_version: 1 }), /b is running; its dependencies are fixed/);
  refusedUnchanged(root, before, imp([A, { ...B, step: 'b2' }], '4', { base_version: 1 }), /b is running; stop it first/);
  // completing with a structural change at the same time is still a structural change
  refusedUnchanged(root, before, imp([A, { ...B, state: 'DONE', repo: 'other-repo' }], '5', { base_version: 1 }), /b is running; its repo is fixed/);
  // the edit doors: add_step cannot overwrite it, set_depends_on cannot re-point it
  refusedUnchanged(root, before, edit('add_step', { step: { ...B, repo: 'other-repo', state: 'READY' } }), /step `b` already exists/);
  refusedUnchanged(root, before, edit('set_depends_on', { changes: [{ step: 'b', depends_on: ['a'], depends_on_notes: { a: 'met' } }] }), /b is running; its dependencies are fixed/);
});

test('R2d RUNNING -> DONE is still accepted through import and set_state; artifact is an annotation', (t) => {
  const { root } = seed(t);
  const ok = send(root, imp([A, { ...B, state: 'DONE', artifact: 'abc1234' }], '2', { base_version: 1 }));
  assert.deepEqual([ok.status, ok.version], ['accepted', 2]);
  const v = show(root).steps.find((s) => s.step === 'b');
  assert.deepEqual([v.state_kind, v.artifact, v.repo], ['done', 'abc1234', 'ops']);

  const { root: r2 } = seed(t);
  const note = send(r2, imp([A, { ...B, artifact: 'run-log.txt' }], '3', { base_version: 1 }));
  assert.deepEqual([note.status, note.version], ['accepted', 2], 'artifact on a running step is an annotation');
  const alias = send(r2, imp([A, { ...B, state: 'DISPATCHED 2026-12-01', artifact: 'run-log.txt' }], '6', { base_version: 2 }));
  assert.deepEqual([alias.status, alias.version], ['accepted', 3], 'a running-kind state text change keeps it running');
  const done = send(r2, edit('set_state', { step: 'b', state: 'DONE' }, 3));
  assert.deepEqual([done.status, done.version], ['accepted', 4]);
  assert.equal(show(r2).steps.find((s) => s.step === 'b').state_kind, 'done');
});
