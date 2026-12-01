/**
 * roadmap-records.test.js — COMP-ROADMAP-TEST-SLICE-1: the record-shape test
 * roadmap and its loader. No network, no git; reads the committed fixture.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { loadRoadmapRecords, validateRecords, checkTree } from '../lib/roadmap-records.js';

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'roadmap-test-slice', 'roadmap.json');
const SRC = { file: 'x.md', line: 1 };
const block = (id) => ({ id, level: 'block', title: `block ${id}`, status: 'IN_PROGRESS', parent: null, priority: null, depends_on: [], source: SRC, last_changed: '2026-11-30' });
const feature = (id, parent) => ({ id, level: 'feature', title: id, status: 'PLANNED', parent, priority: 'P2', depends_on: [], source: SRC, last_changed: '2026-11-30' });
const task = (id, parent) => ({ id, level: 'task', title: id, status: 'IN_PROGRESS', parent, priority: null, depends_on: [], units: [id], verdict: null,
  stamps: { filed: null, dispatched: null, landed: null }, source: { file: `units/${id}`, line: null }, last_changed: '2026-11-30' });

describe('test roadmap fixture', () => {
  const { meta, records, tree } = loadRoadmapRecords(FIXTURE);
  const of = (level) => records.filter((r) => r.level === level);

  test('slice converted with 0 rejects', () => {
    assert.deepEqual(meta.rejects, []);
    assert.equal(meta.counts.rejects, 0);
  });

  test('block count: the three slice blocks plus the blocks the new entries name', () => {
    const ids = of('block').map((b) => b.id);
    assert.equal(ids.length, meta.counts.blocks);
    assert.equal(tree.blocks.length, ids.length);
    for (const id of ['1', '2', '3']) assert.ok(ids.includes(id), `block ${id} present`);
  });

  test('every feature sits under a block and every task under a feature, no orphan', () => {
    const blocks = new Set(of('block').map((b) => b.id));
    const feats = new Set(of('feature').map((f) => f.id));
    for (const f of of('feature')) assert.ok(blocks.has(f.parent), `feature ${f.id} parent ${f.parent}`);
    for (const t of of('task')) assert.ok(feats.has(t.parent), `task ${t.id} parent ${t.parent}`);
    const nested = tree.blocks.reduce((n, b) => n + b.features.length, 0);
    assert.equal(nested, of('feature').length);
    assert.equal(tree.blocks.reduce((n, b) => n + b.features.reduce((m, f) => m + f.tasks.length, 0), 0), of('task').length);
    assert.equal(of('feature').length, meta.counts.features);
    assert.equal(of('task').length, meta.counts.tasks);
  });

  test('no duplicate id within a level', () => {
    for (const level of ['block', 'feature', 'task']) {
      const ids = of(level).map((r) => r.id);
      assert.equal(new Set(ids).size, ids.length, level);
    }
  });

  test('known feature carries its known unit folders', () => {
    const b2 = tree.blocks.find((b) => b.id === '2');
    const f = b2.features.find((x) => x.id === 'BUG-IMPORT-DUMP-OVERLAY-DECISION-HISTORY-1');
    assert.ok(f, 'feature under block 2');
    assert.equal(f.source.file, 'smart-memory-docs/docs/ROADMAP.md');
    assert.equal(f.tasks.length, 1);
    assert.deepEqual(f.tasks[0].units, ['BUG-IMPORT-DUMP-OVERLAY-DECISION-HISTORY-1', 'BUG-IMPORT-DUMP-OVERLAY-DECISION-HISTORY-1-FIX-R1']);
    assert.equal(f.tasks[0].verdict, 'READY TO LAND');
  });

  test('a section entry and a list entry both convert', () => {
    const sec = records.find((r) => r.id === 'BUG-DECISIONS-LINKER-REFUSES-ABOVE-10000-ROWS-1');
    assert.equal(sec.parent, '2');
    assert.equal(sec.source.line, 48);
    const list = records.find((r) => r.id === 'BUG-OPS-FRQ-IDLE-SLOTS-1');
    assert.equal(list.level, 'feature');
    assert.equal(list.priority, 'P3');
    assert.ok(meta.counts.features_by_form.list > 0);
  });

  test('duplicate copies resolved by hand fix, first copy kept', () => {
    const fx = meta.hand_fixes.find((h) => h.id === 'BUG-LAND-PATH-EVIDENCE-1' && h.kind === 'duplicate-id');
    assert.ok(fx);
    assert.equal(records.find((r) => r.id === 'BUG-LAND-PATH-EVIDENCE-1').status, 'PARKED');
  });
});

describe('loader checks', () => {
  test('a valid tree passes', () => {
    const recs = [block('1'), feature('AAA-1', '1'), task('AAA-1', 'AAA-1')];
    assert.deepEqual([...validateRecords(recs), ...checkTree(recs)], []);
  });

  test('contract rejects a feature with no parent, a task with no units, an unknown status', () => {
    const noParent = { ...feature('AAA-1', '1'), parent: null };
    const { units, ...noUnits } = task('AAA-1', 'AAA-1');
    const badStatus = { ...feature('AAA-2', '1'), status: 'OPEN' };
    const errs = validateRecords([noParent, noUnits, badStatus]);
    assert.ok(errs.some((e) => e.startsWith('feature AAA-1')));
    assert.ok(errs.some((e) => e.startsWith('task AAA-1')));
    assert.ok(errs.some((e) => e.startsWith('feature AAA-2')));
  });

  test('tree check names orphans and duplicates', () => {
    const errs = checkTree([block('1'), feature('AAA-1', '9'), task('T-1', 'NONE-1'), block('1')]);
    assert.ok(errs.includes('duplicate block id 1'));
    assert.ok(errs.includes('orphan feature AAA-1: no block 9'));
    assert.ok(errs.includes('orphan task T-1: no feature NONE-1'));
  });

  test('loader throws with every error listed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rr-'));
    const p = join(dir, 'bad.json');
    writeFileSync(p, JSON.stringify({ records: [feature('AAA-1', '9')] }));
    assert.throws(() => loadRoadmapRecords(p), (e) => e.errors.length === 1 && /orphan feature AAA-1/.test(e.message));
  });
});
