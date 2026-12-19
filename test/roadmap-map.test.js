/**
 * roadmap-map.test.js — COMP-ROADMAP-MAP-READ-1: the roadmap records read as a map.
 * Fixture: test/fixtures/roadmap-test-slice/roadmap.json (+ block-assignment.json).
 * Asserts the mechanism: block field on every feature, the U remainder equal to the
 * listed unplaced set, named features with known tasks and flags, the print byte bound,
 * the same node shape at each level, and flags computed without writing.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMap, buildMap, mapLevel, printBlocks, featureFlags, taskFlags, PRINT_BYTE_BOUND, TEST_RECORDS_FILE, FEATURE_FLAGS } from '../lib/roadmap-map.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ASSIGN = JSON.parse(readFileSync(join(ROOT, 'test/fixtures/roadmap-test-slice/block-assignment.json'), 'utf8'));
const map = loadMap();
const NODE_KEYS = ['id', 'level', 'title', 'status', 'parent', 'children', 'by_status', 'open_tasks', 'oldest_open', 'flags', 'drift'];

describe('block on the record', () => {
  test('every feature has a block parent and a placed_by', () => {
    for (const f of map.features) {
      assert.ok(map.blockById.has(f.parent), `${f.id} parent ${f.parent}`);
      assert.ok(['text', 'assigned', 'prefix', 'unplaced'].includes(f.placed_by), `${f.id} placed_by ${f.placed_by}`);
    }
  });

  test('the U remainder equals the listed unplaced set, and every assignment landed on the record', () => {
    const inU = map.features.filter((f) => f.parent === 'U').map((f) => f.id).sort();
    assert.deepEqual(inU, Object.keys(ASSIGN.unplaced).sort());
    assert.equal(inU.length, 32);
    for (const id of inU) assert.equal(map.featureById.get(id).placed_by, 'unplaced');
    for (const [id, a] of Object.entries(ASSIGN.blocks)) {
      const f = map.featureById.get(id);
      assert.equal(f.parent, a.block, id);
      assert.equal(f.placed_by, 'assigned', id);
    }
  });

  test('named assignments: shortlist feature in 3, studio tuner in D, Lite in P, reasoning in R', () => {
    assert.equal(map.featureById.get('MCP-HOSTED-DECISION-TOOLS-REST-1').parent, '3');
    assert.equal(map.featureById.get('STUDIO-LAB-AI-TUNER-1').parent, 'D');
    assert.equal(map.featureById.get('LITE-GRAPH-VIEWER-1').parent, 'P');
    assert.equal(map.featureById.get('GRAPH-GAP-FINDER-1').parent, 'R');
    assert.equal(map.featureById.get('BUG-DECISIONS-LINKER-SEES-1000-ONLY-1').placed_by, 'prefix');
  });
});

describe('top-level print', () => {
  test('stays under the byte bound and has one line per block', () => {
    const out = printBlocks(map);
    assert.ok(Buffer.byteLength(out) < PRINT_BYTE_BOUND, `print is ${Buffer.byteLength(out)} bytes`);
    assert.equal(PRINT_BYTE_BOUND, 2000);
    for (const b of map.blocks) assert.match(out, new RegExp(`^${b.id} `, 'm'));
    assert.match(out, /^ROADMAP blocks 9 features 510 tasks 158 /);
    assert.doesNotMatch(out, /\.\.\. cut/);
  });

  test('a print over the bound is cut at a line with a visible cut line', () => {
    const blocks = Array.from({ length: 60 }, (_, i) => ({ id: `B${i}`, level: 'block', title: 'x'.repeat(60), status: 'PLANNED', parent: null, last_changed: '2026-11-30' }));
    const out = printBlocks(buildMap(blocks));
    assert.ok(Buffer.byteLength(out) <= PRINT_BYTE_BOUND);
    assert.match(out, /\.\.\. cut: \d+ lines over 2000 bytes\n$/);
  });
});

describe('walk down: same node shape at each level', () => {
  test('block level, one block, one feature', () => {
    const top = mapLevel(map);
    assert.equal(top.level, 'block');
    assert.equal(top.node, null);
    assert.equal(top.total, 9);
    const b1 = mapLevel(map, { block: '1' });
    assert.equal(b1.level, 'feature');
    assert.deepEqual(b1.children.map((c) => c.id).sort(), map.featuresOf.get('1').map((f) => f.id).sort());
    const f = mapLevel(map, { feature: 'CLINICAL-TRIALS-PACK-1' });
    assert.equal(f.level, 'task');
    assert.deepEqual(f.children.map((c) => c.id), ['CLINICAL-TRIALS-PACK-1']);
    for (const n of [top.children[0], b1.node, b1.children[0], f.node, f.children[0]]) {
      for (const k of NODE_KEYS) assert.ok(k in n, `${n.level} ${n.id} lacks ${k}`);
    }
  });

  test('block counts roll up from features', () => {
    const b2 = mapLevel(map, { block: '2' });
    assert.equal(b2.node.children, b2.total);
    assert.equal(Object.values(b2.node.by_status).reduce((a, c) => a + c, 0), b2.total);
    assert.equal(b2.node.drift, b2.children.filter((c) => c.drift > 0).length);
    for (const fl of FEATURE_FLAGS) assert.equal(b2.node.flags[fl] ?? 0, b2.children.filter((c) => c.flags[fl]).length, fl);
    assert.equal(b2.node.open_tasks, b2.children.reduce((n, c) => n + c.open_tasks, 0));
  });

  test('limit and flag filter report what was cut', () => {
    const r = mapLevel(map, { block: '2', flag: 'open-with-no-task', limit: 3 });
    assert.equal(r.children.length, 3);
    assert.ok(r.total > 3);
    assert.equal(r.truncated, true);
    for (const c of r.children) assert.equal(c.flags['open-with-no-task'], 1);
    assert.throws(() => mapLevel(map, { block: 'nope' }), /no block nope/);
    assert.throws(() => mapLevel(map, { flag: 'made-up' }), /unknown flag/);
  });
});

describe('task join and drift flags', () => {
  const flagsOf = (id) => map.flagsOf.get(id);
  test('named features with known tasks and flags', () => {
    assert.deepEqual(flagsOf('CLINICAL-TRIALS-PACK-1'), []);
    assert.deepEqual(map.tasksOf.get('CLINICAL-TRIALS-PACK-1').map((t) => t.verdict), ['READY FOR REVIEW']);
    assert.deepEqual(flagsOf('DEMO-CC-UPLIFT-1'), ['open-with-no-task']);
    assert.deepEqual(flagsOf('VIDEO-DECISIONS-LANDING-1'), ['task-with-no-verdict']);
    assert.deepEqual(flagsOf('BUG-DECISIONS-LINKER-SEES-1000-ONLY-1'), ['all-tasks-landed-but-open']);
    assert.deepEqual(flagsOf('BUG-DECISIONS-LINKER-SEARCH-WRONG-CANDIDATES-1'), ['all-tasks-landed-but-open', 'landed-stamp-but-verdict-not-landed']);
    assert.deepEqual(flagsOf('BUG-SNAPSHOT-HIDDEN-CONTENT-1'), ['all-tasks-landed-but-open', 'task-with-no-verdict']);
  });

  test('flag rules on synthetic records', () => {
    const t = (o) => ({ id: 'T', level: 'task', status: 'IN_PROGRESS', verdict: 'READY', stamps: { filed: null, dispatched: null, landed: null }, ...o });
    const f = (status) => ({ id: 'F', level: 'feature', status });
    assert.deepEqual(featureFlags(f('PLANNED'), []), ['open-with-no-task']);
    assert.deepEqual(featureFlags(f('PARKED'), []), [], 'a parked feature owes no task');
    assert.deepEqual(featureFlags(f('COMPLETE'), [t({ verdict: 'LANDED', status: 'COMPLETE' })]), []);
    assert.deepEqual(featureFlags(f('PLANNED'), [t({ verdict: 'LANDED' }), t({ verdict: 'READY' })]), [], 'one task still owed');
    assert.deepEqual(featureFlags(f('PARTIAL'), [t({ verdict: 'LANDED' })]), ['all-tasks-landed-but-open']);
    assert.deepEqual(taskFlags(t({ verdict: 'READY TO LAND', stamps: { filed: null, dispatched: null, landed: '2026-11-30' } })), ['landed-stamp-but-verdict-not-landed']);
    assert.deepEqual(taskFlags(t({ verdict: null })), ['task-with-no-verdict']);
  });

  test('reads write nothing back', () => {
    const before = statSync(TEST_RECORDS_FILE).mtimeMs;
    const text = readFileSync(TEST_RECORDS_FILE, 'utf8');
    printBlocks(loadMap());
    mapLevel(map, { block: '2' });
    assert.equal(statSync(TEST_RECORDS_FILE).mtimeMs, before);
    assert.equal(readFileSync(TEST_RECORDS_FILE, 'utf8'), text);
    assert.ok(map.features.every((f) => !('flags' in f)), 'flags are not stored on records');
  });
});

test('projected tasks with no dates cannot establish an oldest open task',async()=>{
 const {projectMap}=await import('../lib/roadmap-reader/map.js');
 const {map}=projectMap({
  blocks:[{id:'block',level:'block',title:'Group'}],
  features:[{level:'feature',id:'ONE',parent:'block',status:'PLANNED'}],
  tasks:['one','two'].map(id=>({level:'task',id,parent:'ONE',status:'PLANNED'})),
  references:[],skipped:[],roadmapRevision:'current'
 });
 assert.equal(mapLevel(map,{feature:'ONE'}).node.oldest_open,null);
 assert.equal(mapLevel(map,{block:'block'}).node.oldest_open,null);
});
