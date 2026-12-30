// tree-wide: reads every source file under lib and server
/**
 * lib/work-plan.js rules (COMP-PLAN-RECORD-BUILD-1): fold, refusals write nothing, corrupt files are refused by name,
 * import unchanged/changed/frozen, state kinds and aliases, and the one-door census.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyChange, dependencyOrder, findCycle, MAX_STEPS, foldRecords, listPlans, loadWorkPlanConfig, planFile, planSlug, readPlan,
  readPlanRecords, stateKind, WorkPlanCorrupt,
} from '../lib/work-plan.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const P = 'U-1/chain';

function rootWith(t, config) {
  const root = mkdtempSync(join(tmpdir(), 'wp-unit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  if (config) {
    mkdirSync(join(root, '.compose'), { recursive: true });
    writeFileSync(join(root, '.compose', 'compose.json'), JSON.stringify(config));
  }
  return root;
}
const size = (root, id = P) => { try { return statSync(planFile(root, id)).size; } catch { return 0; } };
const steps3 = [
  { step: 'a', depends_on: [], state: 'DONE' },
  { step: 'b', depends_on: ['a'], state: 'RUNNING' },
  { step: 'c', depends_on: ['b'], state: 'WAITING ON b' },
];
const create = (root) => applyChange(root, { op: 'create', plan_id: P, by: 't', reason: 'test', steps: steps3 });
const imp = (stepsIn, sha, extra = {}) => ({ op: 'import', plan_id: P, by: 'importer', reason: 'test', steps: stepsIn, source: { file: 'units/U-1/chain.md', line: 3, sha256: sha }, ...extra });

test('slug rule and file path', () => {
  assert.equal(planSlug('A-1/filed'), 'A-1__filed');
  assert.ok(planFile('/r', 'A-1/filed').endsWith('.compose/data/work-plans/A-1__filed.jsonl'));
});

test('plan id with __ or a leading dot is invalid', (t) => {
  const root = rootWith(t);
  for (const id of ['A__B/x', '../x', 'a/.b']) {
    assert.equal(applyChange(root, { op: 'create', plan_id: id, by: 't', reason: 'test', steps: steps3 }).status, 'invalid', id);
  }
});

test('state kinds: plan_dag words, aliases, other', () => {
  assert.equal(stateKind('DONE'), 'done');
  assert.equal(stateKind('DONE yesterday'), 'done');
  assert.equal(stateKind('DONE: owner picked'), 'done');
  assert.equal(stateKind('WAITING (one per Monday)'), 'other');
  assert.equal(stateKind('WAITING ON a,b'), 'waiting');
  assert.equal(stateKind('HELD owner hold until 10-30'), 'held');
  assert.equal(stateKind('LANDED 2026-10-31 fc71034f78cb'), 'done');
  assert.equal(stateKind('DISPATCHED 2026-11-02'), 'running');
  assert.equal(stateKind('PARKED P3'), 'held');
  assert.equal(stateKind('SUPERSEDED by X'), 'other');
  assert.equal(stateKind('LANDED x', { MERGED: 'done' }), 'other');
});

test('config: bad values warn and fall back; aliases replace the default map', (t) => {
  const a = loadWorkPlanConfig(rootWith(t, { work_plan: { table_import: 'sometimes', state_aliases: { MERGED: 'done', BAD: 'nope' } } }));
  assert.equal(a.table_import, 'reimport');
  assert.deepEqual(a.state_aliases, { MERGED: 'done' });
  assert.equal(a.warnings.length, 2);
  const b = loadWorkPlanConfig(rootWith(t));
  assert.deepEqual(b, { table_import: 'reimport', state_aliases: { LANDED: 'done', DISPATCHED: 'running', PARKED: 'held' }, warnings: [] });
});

test('refusals write nothing: stale version, cycle, unknown name, remove started, bad state', (t) => {
  const root = rootWith(t);
  assert.equal(create(root).status, 'accepted');
  const before = size(root);
  const cases = [
    [{ op: 'set_state', plan_id: P, base_version: 0, by: 't', reason: 'test', step: 'c', state: 'READY' }, 'plan is at version 1, you sent 0'],
    [{ op: 'set_depends_on', plan_id: P, base_version: 1, by: 't', reason: 'r', changes: [{ step: 'c', depends_on: ['zzz'] }] }, 'unknown dependency `zzz`'],
    [{ op: 'add_step', plan_id: P, base_version: 1, by: 't', reason: 'test', step: { step: 'd', depends_on: ['d'], state: 'READY' } }, 'depends on itself'],
    [{ op: 'remove_step', plan_id: P, base_version: 1, by: 't', reason: 'r', step: 'a' }, 'a is done'],
    [{ op: 'remove_step', plan_id: P, base_version: 1, by: 't', reason: 'r', step: 'nope' }, 'unknown step `nope`'],
    [{ op: 'set_state', plan_id: P, base_version: 1, by: 't', reason: 'test', step: 'c', state: 'MAYBE' }, 'is not RUNNING'],
    [{ op: 'set_state', plan_id: P, base_version: 1, by: 't', reason: 'test', step: 'c', state: 'DONE yesterday' }, 'is not RUNNING'],
    [{ op: 'set_state', plan_id: P, base_version: 1, by: 't', reason: 'test', step: 'c', state: 'HELD ok' }, 'HELD needs a reason'],
    [{ op: 'set_state', plan_id: P, base_version: 1, by: 't', reason: 'test', step: 'c', state: 'WAITING ON q' }, 'WAITING ON unknown step `q`'],
    [{ op: 'set_state', plan_id: P, base_version: 1, by: 't', reason: 'test', step: 'a', state: 'RUNNING' }, 'a is done'],
    [{ op: 'hold', plan_id: P, base_version: 1, by: 't', reason: 'owner hold for now', steps: ['b'] }, 'b is running'],
    [{ op: 'release', plan_id: P, base_version: 1, by: 't', reason: 'test', steps: ['c'] }, 'not held by a hold change'],
    [{ op: 'create', plan_id: P, by: 't', reason: 'test', steps: steps3 }, 'exists at version 1'],
    [{ op: 'set_depends_on', plan_id: P, base_version: 1, by: 't', reason: 'r', changes: [{ step: 'b', depends_on: ['c'] }] }, 'cycle: b -> c -> b'],
  ];
  for (const [req, want] of cases) {
    const r = applyChange(root, req);
    assert.equal(r.status, 'refused', want);
    assert.ok(r.reason.includes(want), `${want} :: ${r.reason}`);
    assert.equal(size(root), before, want);
  }
  assert.equal(readPlan(root, P).version, 1);
});

test('invalid requests: shape errors name the field', (t) => {
  const root = rootWith(t);
  assert.equal(applyChange(root, { op: 'set_state', plan_id: P, by: 't', reason: 'test', step: 'a' }).status, 'invalid');
  assert.equal(applyChange(root, { op: 'hold', plan_id: P, base_version: 0, by: 't', reason: 'short', steps: ['a'] }).status, 'invalid');
  assert.equal(applyChange(root, { op: 'create', plan_id: P, by: 't', reason: 'test', steps: [{ step: 'a,b', depends_on: [], state: 'READY' }] }).status, 'invalid');
  assert.equal(applyChange(root, null).status, 'invalid');
  assert.equal(size(root), 0);
});

test('a write to a missing plan is refused', (t) => {
  const r = applyChange(rootWith(t), { op: 'set_state', plan_id: P, base_version: 0, by: 't', reason: 'test', step: 'a', state: 'DONE' });
  assert.deepEqual([r.status, r.reason], ['refused', `no plan ${P}`]);
});

test('corrupt or torn plan file is refused by name, never read as empty', (t) => {
  const root = rootWith(t);
  create(root);
  appendFileSync(planFile(root, P), '{"half":');
  assert.throws(() => readPlanRecords(root, P), WorkPlanCorrupt);
  const r = applyChange(root, { op: 'set_state', plan_id: P, base_version: 1, by: 't', reason: 'test', step: 'c', state: 'READY' });
  assert.equal(r.status, 'refused');
  assert.match(r.reason, /plan file unreadable: .*U-1__chain\.jsonl: last line is torn/);
  const listed = listPlans(root);
  assert.equal(listed.length, 1);
  assert.match(listed[0].error, /torn/);
  // D8: the row still says which plan it is, so a reader can keep that plan as "not read" instead of taking it for gone
  for (const full of [false, true]) assert.equal(listPlans(root, { full })[0].plan_id, P);
  writeFileSync(planFile(root, P), '');
  assert.deepEqual(listPlans(root, { full: true }).map((r) => [r.plan_id, typeof r.error]), [[P, 'string']]);
});

test('fold rejects a record out of sequence', () => {
  const rec = { op: 'create', plan_id: P, base_version: 0, version: 1, by: 't', reason: 'test', steps: steps3 };
  assert.equal(foldRecords([rec], P).steps.length, 3);
  assert.throws(() => foldRecords([{ ...rec, version: 2 }], P), /out of sequence/);
  assert.throws(() => foldRecords([rec, { ...rec, base_version: 1, version: 2 }], P), /create after the first line/);
  assert.throws(() => foldRecords([{ ...rec, plan_id: 'X/y' }], P), /plan_id/);
});

test('reads fold from disk every time (no cache)', (t) => {
  const root = rootWith(t);
  create(root);
  assert.equal(readPlan(root, P).version, 1);
  applyChange(root, { op: 'set_state', plan_id: P, base_version: 1, by: 't', reason: 'test', step: 'b', state: 'DONE' });
  assert.equal(readPlan(root, P).version, 2);
});

test('same state again is unchanged and writes nothing; set_state on a held step drops held_from', (t) => {
  const root = rootWith(t);
  create(root);
  const before = size(root);
  assert.equal(applyChange(root, { op: 'set_state', plan_id: P, base_version: 1, by: 't', reason: 'test', step: 'b', state: 'RUNNING' }).status, 'unchanged');
  assert.equal(size(root), before);
  applyChange(root, { op: 'hold', plan_id: P, base_version: 1, by: 't', reason: 'owner hold tonight', steps: ['c'] });
  assert.equal(readPlan(root, P).steps[2].held_from, 'WAITING ON b');
  applyChange(root, { op: 'set_state', plan_id: P, base_version: 2, by: 't', reason: 'test', step: 'c', state: 'READY' });
  assert.equal(readPlan(root, P).steps[2].held_from, undefined);
});

test('import: first import, same sha unchanged, new sha records one change, frozen refuses', (t) => {
  const root = rootWith(t);
  const r1 = applyChange(root, imp(steps3, SHA_A, { unit: 'U-1' }));
  assert.deepEqual([r1.status, r1.summary], ['accepted', 'imported from table (3 steps)']);
  const v1 = readPlan(root, P);
  assert.deepEqual(v1.source, { file: 'units/U-1/chain.md', line: 3, sha256: SHA_A });
  assert.equal(applyChange(root, imp(steps3, SHA_A, { base_version: 1 })).status, 'unchanged');
  assert.equal(readPlan(root, P).log.length, 1);
  const edited = [...steps3.slice(0, 2), { step: 'c', depends_on: ['b'], state: 'READY' }, { step: 'd', depends_on: [], state: 'READY' }];
  const r2 = applyChange(root, imp(edited, SHA_B, { base_version: 1 }));
  assert.deepEqual([r2.status, r2.version, r2.summary], ['accepted', 2, 'imported from table: +1 -0 ~1']);
  const v2 = readPlan(root, P);
  assert.equal(v2.source.sha256, SHA_B);
  assert.deepEqual(v2.log[1].effect.added, ['d']);
  const frozen = rootWith(t, { work_plan: { table_import: 'frozen' } });
  applyChange(frozen, imp(steps3, SHA_A));
  const before = size(frozen);
  const r3 = applyChange(frozen, imp(edited, SHA_B, { base_version: 1 }));
  assert.equal(r3.status, 'refused');
  assert.match(r3.reason, /frozen; edit the plan with work-plan-cli\.js change/);
  assert.equal(size(frozen), before);
});

test('import: free-text state warns (kind other), unknown dependency or a cycle refuses', (t) => {
  const root = rootWith(t);
  const r = applyChange(root, imp([{ step: 'x', depends_on: [], state: 'SUPERSEDED by Y' }], SHA_A));
  assert.equal(r.status, 'accepted');
  assert.deepEqual(r.warnings, ['step `x` state `SUPERSEDED by Y` has no known kind (other)']);
  assert.equal(readPlan(root, P).steps[0].state_kind, 'other');
  const held = applyChange(rootWith(t), imp([{ step: 'x', depends_on: [], state: 'HELD ok' }], SHA_A));
  assert.equal(held.status, 'accepted');
  assert.match(held.warnings[0], /HELD needs a reason/);
  const root2 = rootWith(t);
  assert.match(applyChange(root2, imp([{ step: 'x', depends_on: ['q'], state: 'READY' }], SHA_A)).reason, /unknown dependency `q`/);
  assert.match(applyChange(root2, imp([{ step: 'x', depends_on: ['y'], state: 'READY' }, { step: 'y', depends_on: ['x'], state: 'READY' }], SHA_A)).reason, /cycle: x -> y -> x/);
  assert.equal(size(root2), 0);
});

test('a dependency note must name a dependency', (t) => {
  const r = applyChange(rootWith(t), { op: 'create', plan_id: P, by: 't', reason: 'test', steps: [{ step: 'a', depends_on: [], depends_on_notes: { z: 'met' }, state: 'READY' }] });
  assert.match(r.reason, /note for `z`, which is not a dependency/);
});

test('a later state_aliases edit never breaks replay of stored changes', (t) => {
  const root = rootWith(t);
  applyChange(root, { op: 'create', plan_id: P, by: 't', reason: 'test', steps: [{ step: 'a', depends_on: [], state: 'PARKED P3' }] });
  applyChange(root, { op: 'remove_step', plan_id: P, base_version: 1, by: 't', reason: 'gone', step: 'a' });
  writeFileSync(join(root, '.compose', 'compose.json'), JSON.stringify({ work_plan: { state_aliases: { PARKED: 'running' } } }));
  assert.equal(readPlan(root, P).version, 2);
});

test('the contract bound on steps is MAX_STEPS', () => {
  const schema = JSON.parse(readFileSync(join(REPO, 'contracts', 'work-plan.schema.json'), 'utf-8'));
  for (const op of ['op_create', 'op_import']) assert.equal(schema.definitions[op].properties.steps.maxItems, MAX_STEPS, op);
});

test('graph helpers: cycle from the first names, dependency order', () => {
  const s = [
    { step: 'author', depends_on: ['land'] }, { step: 'review', depends_on: ['author'] }, { step: 'land', depends_on: ['review'] },
  ];
  assert.deepEqual(findCycle(s, ['author']), ['author', 'land', 'review', 'author']);
  assert.deepEqual(dependencyOrder([{ step: 'x', depends_on: ['y'] }, { step: 'y', depends_on: [] }, { step: 'z', depends_on: [] }]), ['y', 'z', 'x']);
});

test('census (2.5 line 3): lib/work-plan.js is the only writer of work-plans/', () => {
  const hits = [];
  for (const dir of ['lib', 'server']) {
    const walk = (d) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); continue; }
        if (!/\.(m?js|cjs|ts)$/.test(e.name)) continue;
        const text = readFileSync(p, 'utf-8');
        if (/work-plans/.test(text) && !p.endsWith(join('lib', 'work-plan.js'))) hits.push(p);
      }
    };
    walk(join(REPO, dir));
  }
  assert.deepEqual(hits, []);
});
