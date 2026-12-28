/**
 * lib/work-plan-job.js through the one door (COMP-PLAN-JOB-WRITE-1): link on READY, link on DONE refused with nothing written,
 * relaunch replaces only when `replaces` is the old launch's mark (COMP-PLAN-STEP-STATE-1 r3), an end ends only the same mark, end marks job.ended (DONE, FAILED, back to the state before the launch),
 * replays are unchanged, a stale base_version is refused, an import keeps the link, `list --full` shape.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyChange, foldRecords, listPlans, planFile, readPlan, readPlanRecords, tableSha } from '../lib/work-plan.js';
import { main } from '../lib/work-plan-cli.js';

const P = 'U-9/chain';
const T0 = '2026-12-01T10:00:00+08:00';
const T1 = '2026-12-01T10:05:00+08:00';
const STEPS = [
  { step: 'author', depends_on: [], state: 'READY' },
  { step: 'review', depends_on: ['author'], state: 'WAITING ON author' },
  { step: 'done-one', depends_on: [], state: 'DONE abc1234' },
  { step: 'parked', depends_on: [], state: 'HELD owner hold until monday' },
];

function root(t) {
  const r = mkdtempSync(join(tmpdir(), 'wp-job-'));
  t.after(() => rmSync(r, { recursive: true, force: true }));
  // An import, as plan_dag.py sends it: free state text (`DONE abc1234`) is read as written, a strict create refuses it.
  const src = { file: 'units/U-9/chain.md', line: 1, sha256: 'a'.repeat(64) };
  assert.equal(applyChange(r, { op: 'import', plan_id: P, unit: 'U-9', by: 't', reason: 'test', steps: STEPS, source: src }).status, 'accepted');
  return r;
}
const bytes = (r) => statSync(planFile(r, P)).size;
const step = (r, name) => readPlan(r, P).steps.find((s) => s.step === name);
const job = (label, extra = {}) => ({ id: label, label, session: 's1', mark: `${label}:m1`, engine: 'codex', launched_at: T0, ...extra });
const link = (r, name, j, extra = {}) => applyChange(r, {
  op: 'link_job', plan_id: P, base_version: readPlan(r, P).version, by: 'detach_job', reason: `launch ${j.label}`, step: name, job: j, ...extra,
});
const end = (r, name, label, state, extra = {}) => applyChange(r, {
  op: 'link_job', plan_id: P, base_version: readPlan(r, P).version, by: 'detach_job', reason: `end ${label}`, step: name,
  end: { label, mark: `${label}:m1`, state, at: T1, ...extra },
});

test('link on READY: RUNNING, job written with from, one change record, version +1', (t) => {
  const r = root(t);
  const v0 = readPlan(r, P).version;
  const res = link(r, 'author', job('a-1', { work_kind: 'author' }));
  assert.equal(res.status, 'accepted');
  const plan = readPlan(r, P);
  assert.equal(plan.version, v0 + 1);
  const s = plan.steps.find((x) => x.step === 'author');
  assert.equal(s.state, 'RUNNING');
  assert.equal(s.state_kind, 'running');
  assert.deepEqual(s.job, { ...job('a-1', { work_kind: 'author' }), from: 'READY', launches: 1 }); // r5: the launch count
  const rec = plan.log.at(-1);
  assert.equal(rec.op, 'link_job');
  assert.deepEqual(rec.effect, { step: 'author', from: 'READY', to: 'RUNNING', job: 'a-1' });
  assert.ok(plan.blocked.some((b) => b.step === 'review'));
});

test('link on a DONE or HELD step is refused and writes nothing', (t) => {
  const r = root(t);
  const before = bytes(r);
  const done = link(r, 'done-one', job('d-1'));
  assert.equal(done.status, 'refused');
  assert.match(done.reason, /done-one is done; a done step stays/);
  const held = link(r, 'parked', job('h-1'));
  assert.equal(held.status, 'refused');
  assert.match(held.reason, /held; release it first/);
  assert.equal(bytes(r), before);
  assert.equal(step(r, 'done-one').job, undefined);
});

test('the same launch again is unchanged; a relaunch needs the old launch id in replaces and keeps from', (t) => {
  const r = root(t);
  link(r, 'author', job('a-1'));
  const before = bytes(r);
  assert.equal(link(r, 'author', job('a-1')).status, 'unchanged');
  const no = link(r, 'author', job('a-1-W1'), { reason: 'relaunch' });
  assert.equal(no.status, 'refused');
  assert.match(no.reason, /runs job a-1 launch a-1:m1 \(not ended\); a relaunch names that launch id in replaces/);
  // COMP-PLAN-STEP-STATE-1 r3 negative controls: the old label in reason, or another launch's mark, never relinks.
  assert.equal(link(r, 'author', job('a-1-W1'), { reason: 'reroute of a-1 to seat 3' }).status, 'refused');
  assert.equal(link(r, 'author', job('a-1-W1'), { reason: 'reroute of a-1', replaces: 'a-1:m2' }).status, 'refused');
  assert.equal(link(r, 'author', job('a-1', { mark: 'a-1:m2' }), { reason: 'relaunch a-1', replaces: 'other:m1' }).status, 'refused');
  assert.equal(bytes(r), before);
  const yes = link(r, 'author', job('a-1-W1'), { reason: 'reroute to seat 3', replaces: 'a-1:m1' });
  assert.equal(yes.status, 'accepted');
  const s = step(r, 'author');
  assert.equal(s.job.label, 'a-1-W1');
  assert.equal(s.job.from, 'READY');
  assert.equal(readPlan(r, P).log.at(-1).effect.replaced, 'a-1');
});

test('end DONE marks job.ended, frees the next step; the same end again is unchanged', (t) => {
  const r = root(t);
  link(r, 'author', job('a-1'));
  const res = end(r, 'author', 'a-1', 'DONE VERDICT: READY x=1', { outcome: 'VERDICT: READY x=1' });
  assert.equal(res.status, 'accepted');
  const plan = readPlan(r, P);
  const s = plan.steps.find((x) => x.step === 'author');
  assert.equal(s.state_kind, 'done');
  assert.equal(s.job.ended, true);
  assert.equal(s.job.ended_at, T1);
  assert.deepEqual(plan.ready.includes('review'), true);
  const v = plan.version;
  assert.equal(end(r, 'author', 'a-1', 'DONE VERDICT: READY x=1').status, 'unchanged');
  assert.equal(readPlan(r, P).version, v);
});

test('end FAILED leaves running (the job\'s own end only); another label or a non-end state is refused', (t) => {
  const r = root(t);
  link(r, 'author', job('a-1'));
  const before = bytes(r);
  assert.match(end(r, 'author', 'other', 'FAILED exit 3').reason, /runs job a-1 launch a-1:m1, not other launch other:m1/);
  // COMP-PLAN-STEP-STATE-1 r3 (H2): an end of the same label but another launch (a delayed end of a replaced launch) is refused.
  assert.match(end(r, 'author', 'a-1', 'FAILED exit 1', { mark: 'a-1:m0' }).reason, /runs job a-1 launch a-1:m1, not a-1 launch a-1:m0/);
  assert.match(end(r, 'author', 'a-1', 'WAITING ON review').reason, /ends as DONE, FAILED or the state before its launch/);
  assert.equal(bytes(r), before);
  assert.equal(end(r, 'author', 'a-1', 'FAILED exit 3: no report').status, 'accepted');
  const s = step(r, 'author');
  assert.equal(s.state_kind, 'failed');
  assert.ok(readPlan(r, P).blocked.some((b) => b.step === 'review'));
  // A hand set_state of a running step to FAILED is still refused: only the job's end is exempt.
  link(r, 'author', job('a-2'), { reason: 'retry' });
  const hand = applyChange(r, { op: 'set_state', plan_id: P, base_version: readPlan(r, P).version, by: 't', reason: 'r', step: 'author', state: 'FAILED' });
  assert.equal(hand.status, 'refused');
});

test('a refused launch ends back to the state before it', (t) => {
  const r = root(t);
  link(r, 'author', job('a-1'));
  const res = end(r, 'author', 'a-1', 'READY', { outcome: 'WORK MODEL GATE (claude shim): seat refused' });
  assert.equal(res.status, 'accepted');
  const s = step(r, 'author');
  assert.equal(s.state, 'READY');
  assert.equal(s.job.ended, true);
  assert.equal(s.job.outcome, 'WORK MODEL GATE (claude shim): seat refused');
  assert.ok(readPlan(r, P).ready.includes('author'));
});

test('ending a step with no job, or a job that ended with another state, is refused', (t) => {
  const r = root(t);
  assert.match(end(r, 'author', 'a-1', 'DONE').reason, /has no job/);
  link(r, 'author', job('a-1'));
  end(r, 'author', 'a-1', 'FAILED exit 1');
  assert.match(end(r, 'author', 'a-1', 'READY').reason, /already ended as `FAILED exit 1`/);
});

test('a stale base_version is refused and nothing is written', (t) => {
  const r = root(t);
  const v = readPlan(r, P).version;
  link(r, 'author', job('a-1'));
  const before = bytes(r);
  const res = applyChange(r, { op: 'link_job', plan_id: P, base_version: v, by: 'd', reason: 'end a-1', step: 'author', end: { label: 'a-1', mark: 'a-1:m1', state: 'DONE', at: T1 } });
  assert.equal(res.status, 'refused');
  assert.match(res.reason, /plan is at version/);
  assert.equal(bytes(r), before);
});

test('request shape: job and end together, or a job carrying from, is invalid', (t) => {
  const r = root(t);
  const base = { op: 'link_job', plan_id: P, base_version: 1, by: 'd', reason: 'x', step: 'author' };
  assert.equal(applyChange(r, { ...base, job: job('a'), end: { label: 'a', state: 'DONE', at: T1 } }).status, 'invalid');
  assert.equal(applyChange(r, { ...base, job: { ...job('a'), from: 'READY' } }).status, 'invalid');
  assert.equal(applyChange(r, { ...base }).status, 'invalid');
  // COMP-PLAN-STEP-STATE-1 r3: an end without its launch id (or a blank one), or an end carrying replaces, is invalid.
  assert.equal(applyChange(r, { ...base, end: { label: 'a', state: 'DONE', at: T1 } }).status, 'invalid');
  assert.equal(applyChange(r, { ...base, end: { label: 'a', mark: '', state: 'DONE', at: T1 } }).status, 'invalid');
  assert.equal(applyChange(r, { ...base, end: { label: 'a', mark: 'a:m1', state: 'DONE', at: T1 }, replaces: 'a:m1' }).status, 'invalid');
});

test('a table import keeps the link and the table identity ignores it', (t) => {
  const r = rootWith2(t);
  link2(r);
  const v = readPlan(r, P).version;
  const table = STEPS.map((s) => (s.step === 'author' ? { ...s, state: 'RUNNING' } : s));
  assert.equal(tableSha(readPlan(r, P).steps), tableSha(table));
  const res = applyChange(r, { op: 'import', plan_id: P, base_version: v, by: 'importer', reason: 'reimport', steps: table, source: { file: 'u.md', line: 1, sha256: 'b'.repeat(64) } });
  // The plan was edited by link_job since its import: piece 1's rule refuses a replacing import (never rebased).
  assert.equal(res.status, 'refused');
  assert.equal(step(r, 'author').job.label, 'a-1');
});

function rootWith2(t) {
  const r = mkdtempSync(join(tmpdir(), 'wp-job-'));
  t.after(() => rmSync(r, { recursive: true, force: true }));
  applyChange(r, { op: 'import', plan_id: P, by: 'importer', reason: 'table', steps: STEPS, source: { file: 'u.md', line: 1, sha256: 'a'.repeat(64) } });
  return r;
}
function link2(r) { assert.equal(link(r, 'author', job('a-1')).status, 'accepted'); }

test('list --full: every plan view without its log, job included; plain list unchanged', (t) => {
  const r = root(t);
  link(r, 'author', job('a-1'));
  const [row] = listPlans(r, { full: true });
  assert.equal(row.plan_id, P);
  assert.equal(row.log, undefined);
  assert.equal(row.log_length, 2);
  assert.equal(row.steps.find((s) => s.step === 'author').job.label, 'a-1');
  assert.deepEqual(listPlans(r)[0], { plan_id: P, version: 2, steps: 4, ready: 0 });
  let out = '';
  const io = { out: { write: (x) => { out += x; } }, err: { write: () => {} } };
  assert.equal(main(['list', '--root', r, '--json', '--full'], io), 0);
  assert.equal(JSON.parse(out)[0].steps.length, 4);
});

test('COMP-PLAN-STEP-STATE-1 r3 (H2): a delayed end of a replaced launch never ends the replacement; its own end does', (t) => {
  const r = root(t);
  link(r, 'author', job('a-1'));
  assert.equal(link(r, 'author', job('a-1', { mark: 'a-1:m2' }), { reason: 'relaunch', replaces: 'a-1:m1' }).status, 'accepted');
  const before = bytes(r);
  const late = end(r, 'author', 'a-1', 'FAILED exit 1: no report');   // carries a-1:m1, the replaced launch
  assert.equal(late.status, 'refused');
  assert.equal(bytes(r), before);
  assert.equal(step(r, 'author').state, 'RUNNING');
  assert.equal(step(r, 'author').job.mark, 'a-1:m2');
  assert.equal(end(r, 'author', 'a-1', 'DONE', { mark: 'a-1:m2' }).status, 'accepted');
  // the same end again (same mark, same state) is unchanged; the replaced launch's end after it is still refused
  assert.equal(end(r, 'author', 'a-1', 'DONE', { mark: 'a-1:m2' }).status, 'unchanged');
  assert.equal(end(r, 'author', 'a-1', 'DONE').status, 'refused');
});

test('COMP-PLAN-STEP-STATE-1 r4 (H4 replay): an intervening failure does not switch the predecessor check off', (t) => {
  const r = root(t);
  assert.equal(link(r, 'author', job('a-1')).status, 'accepted');
  assert.equal(end(r, 'author', 'a-1', 'FAILED exit 1').status, 'accepted');
  // C's request was captured naming A, then B took the step and failed before C's write was delivered
  assert.equal(link(r, 'author', job('b-1'), { replaces: 'a-1:m1' }).status, 'accepted');
  assert.equal(end(r, 'author', 'b-1', 'FAILED exit 1').status, 'accepted');
  const n = bytes(r);
  const res = link(r, 'author', job('c-1'), { replaces: 'a-1:m1' });
  assert.equal(res.status, 'refused', JSON.stringify(res));
  assert.match(JSON.stringify(res), /replaces names launch a-1:m1/);
  assert.equal(bytes(r), n);
  assert.equal(step(r, 'author').state, 'FAILED exit 1');
  assert.equal(step(r, 'author').job.mark, 'b-1:m1');
  // a replaces with no job on the step is refused too; B's own continuation is accepted and keeps replaces for the reader
  assert.equal(link(r, 'review', job('d-1'), { replaces: 'x:m1' }).status, 'refused');
  const ok = link(r, 'author', job('c-2'), { replaces: 'b-1:m1' });
  assert.equal(ok.status, 'accepted');
  assert.equal(step(r, 'author').job.replaces, 'b-1:m1');
});

test('COMP-PLAN-STEP-STATE-1 r4 (M3 replay): a whitespace-only mark names no launch', (t) => {
  const r = root(t);
  const res = link(r, 'author', job('w-1', { mark: ' ' }));
  assert.notEqual(res.status, 'accepted');
  assert.equal(step(r, 'author').state, 'READY');
  assert.equal(link(r, 'author', job('w-2')).status, 'accepted');
  const e = end(r, 'author', 'w-2', 'DONE abc', { mark: '  ' });
  assert.notEqual(e.status, 'accepted');
  assert.equal(step(r, 'author').state, 'RUNNING');
});

test('COMP-PLAN-STEP-STATE-1 r5: every launch on a step is counted (fresh, relaunch, after an end); an end records its state', (t) => {
  const r = root(t);
  assert.equal(link(r, 'author', job('a-1')).status, 'accepted');
  assert.equal(step(r, 'author').job.launches, 1);
  assert.equal(end(r, 'author', 'a-1', 'FAILED exit 1').status, 'accepted');
  assert.equal(step(r, 'author').job.ended_state, 'FAILED exit 1');
  assert.equal(step(r, 'author').job.launches, 1);
  // a fresh launch after the end (no replaces) is still a second launch in this step's history (notes U-r5-4)
  assert.equal(link(r, 'author', job('b-1')).status, 'accepted');
  assert.equal(step(r, 'author').job.launches, 2);
  assert.equal(link(r, 'author', job('c-1'), { replaces: 'b-1:m1' }).status, 'accepted');
  assert.equal(step(r, 'author').job.launches, 3);
  // the same launch again is unchanged and counts nothing
  assert.equal(link(r, 'author', job('c-1'), { replaces: 'b-1:m1' }).status, 'unchanged');
  assert.equal(step(r, 'author').job.launches, 3);
  assert.equal(end(r, 'author', 'c-1', 'DONE abc').status, 'accepted');
  assert.deepEqual([step(r, 'author').job.launches, step(r, 'author').job.ended_state], [3, 'DONE abc']);
  // a request may not set the count or the end state itself
  assert.notEqual(link(r, 'review', job('d-1', { launches: 1 })).status, 'accepted');
});

test('COMP-PLAN-STEP-STATE-1 r5 (review-r4 H3): stored pre-r4 H4 history replays with every event kept and the count at 3', (t) => {
  const r = root(t);
  assert.equal(link(r, 'author', job('a-1')).status, 'accepted');
  assert.equal(link(r, 'author', job('b-1'), { replaces: 'a-1:m1' }).status, 'accepted');
  assert.equal(end(r, 'author', 'b-1', 'FAILED exit 1').status, 'accepted');
  // the record r3 accepted: C with a stale replaces=A, appended as stored history (r4+ refuses it on a fresh write)
  const recs = readPlanRecords(r, P);
  const lastRec = recs.at(-1);
  const c = { ...lastRec, version: lastRec.version + 1, base_version: lastRec.version, reason: 'launch c-1', step: 'author', job: job('c-1'), replaces: 'a-1:m1' };
  delete c.end; delete c.effect;
  appendFileSync(planFile(r, P), `${JSON.stringify(c)}\n`);
  const s = step(r, 'author');
  assert.equal(s.job.mark, 'c-1:m1');
  assert.equal(s.job.replaces, 'a-1:m1');
  assert.equal(s.job.from, 'FAILED exit 1');
  assert.equal(s.job.launches, 3, 'the reader sees three launches and says unknown (Cadence U-r5-3)');
  // stored records carry ops, not the count: the fold computes it from the launches it replays (A, B here)
  const old = foldRecords(recs.map((x) => (x.job ? { ...x } : x)), P);
  assert.equal(old.steps.find((x) => x.step === 'author').job.launches, 2);
});

test('COMP-PLAN-STEP-STATE-1 r5 (review-r4 M6): a U+0085 or U+001C-only mark names no launch, as Python str.strip', (t) => {
  const r = root(t);
  for (const m of ['\u0085', '\u001c', ' \u0085\u001f ']) assert.notEqual(link(r, 'author', job('n-1', { mark: m })).status, 'accepted', JSON.stringify(m));
  assert.equal(step(r, 'author').state, 'READY');
});
