/**
 * roadmap-narrative.test.js — SM-ROADMAP-RECORDS-1: the narrative roadmap reader, the records writer, the converter, and
 * the migrator's silent no-op. Fixture lines are the real SmartMemory shapes (### X — T, ## BUG-X, ### X - T, list items).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { readNarrativeRoadmap, orphanPlan, statusWord } from '../lib/roadmap-narrative-read.js';
import { fileNarrativeEntry, setNarrativeStatus, narrativeDrift, NarrativeWriteRefused } from '../lib/roadmap-narrative-write.js';
import { convertNarrative } from '../lib/roadmap-narrative-convert.js';
import { migrateRoadmap } from '../lib/migrate-roadmap.js';

const BT = '`';
const ROADMAP = [
  '# SmartMemory Roadmap', '',
  '## Track A — ingest', '',
  '0⭐. **LIST-ONE-1** ' + BT + 'PLANNED' + BT + ' — P1. A list-only entry. More words here.',
  '3c. **LIST-DONE-1** ' + BT + 'COMPLETE' + BT + ' (2026-01-01) — shipped.',
  '- **MENTION-1** is only mentioned.',
  '- **SEC-ONE-1** ' + BT + 'PLANNED' + BT + ' — pointer to its section.', '',
  '### SEC-ONE-1 — First section', '',
  '**Status:** ' + BT + 'IN_PROGRESS' + BT + ' (2026-12-01) · **Priority:** P2 · **Lane:** ops · **Kind:** Bug', '',
  '**Depends On:** DEP-A-1, DEP-B-1 (why) · **Blocks:** BLK-1', '',
  'Prose of one.', '',
  '#### Sub heading (stays inside)', '',
  BT + BT + BT, '## NOT-A-HEADING-1 inside a fence', BT + BT + BT, '',
  '### SEC-EXT-1 — External pointer', '',
  '**Status:** EXTERNAL (pointer only, tracked elsewhere)', '',
  '### GROUP-ONLY-1 — groups list entries', '',
  '1. **GROUPED-ITEM-1** ' + BT + 'PARTIAL' + BT + ' — inside a group.', '',
  '## Revision History', '',
  '| date | what |', '|---|---|', '| 2026-01-01 | x |', '',
  '## BUG-LAST-1', '',
  '**Status:** ' + BT + 'PLANNED' + BT + ' (filed 2026-12-12) · **Priority:** P3', '',
  'Came from: SOME-UNIT-1', '',
  '### BUG-LAST-2 - hyphen title', '',
  '**Status:** PARKED — waiting', '',
].join('\n');

function ws(text = ROADMAP) {
  const root = mkdtempSync(join(tmpdir(), 'sm-roadmap-records-'));
  mkdirSync(join(root, 'docs', 'features'), { recursive: true });
  writeFileSync(join(root, 'docs', 'ROADMAP.md'), text);
  return { root, roadmapPath: join(root, 'docs', 'ROADMAP.md'), featuresDir: join(root, 'docs', 'features') };
}

describe('readNarrativeRoadmap', () => {
  const r = readNarrativeRoadmap(ROADMAP);
  const sec = (c) => r.sections.find((e) => e.code === c);
  test('every id section with code, title, status word and labels', () => {
    assert.deepEqual(r.sections.map((e) => e.code), ['SEC-ONE-1', 'SEC-EXT-1', 'GROUP-ONLY-1', 'BUG-LAST-1', 'BUG-LAST-2']);
    const s = sec('SEC-ONE-1');
    assert.equal(s.title, 'First section');
    assert.equal(s.status, 'IN_PROGRESS');
    assert.equal(s.priority, 'P2');
    assert.equal(s.lane, 'ops');
    assert.equal(s.kind, 'Bug');
    assert.deepEqual(s.dependsIds, ['DEP-A-1', 'DEP-B-1']);
    assert.deepEqual(s.blocksIds, ['BLK-1']);
    assert.equal(sec('BUG-LAST-1').cameFrom, 'SOME-UNIT-1');
    assert.equal(sec('BUG-LAST-2').title, 'hyphen title');
    assert.equal(sec('BUG-LAST-2').status, 'PARKED');
  });
  test('a status is a word or null, never a sentence fragment', () => {
    assert.equal(sec('SEC-EXT-1').status, null);
    assert.equal(sec('SEC-EXT-1').statusProblem, 'unknown-status-word');
    assert.equal(sec('GROUP-ONLY-1').statusProblem, 'no-status-line');
    for (const e of r.sections) assert.ok(e.status === null || /^[A-Z_]+$/.test(e.status), e.code);
    assert.deepEqual(statusWord('~~COMPLETE~~ → **RETIRED**'), { status: null, problem: 'unknown-status-word', raw: '~~COMPLETE~~ → **RETIRED**' });
  });
  test('byte ranges cut the section exactly; a sub heading stays inside, a fenced heading is ignored', () => {
    const buf = Buffer.from(ROADMAP);
    const s = sec('SEC-ONE-1');
    const cut = buf.subarray(s.bytes[0], s.bytes[1]).toString();
    assert.ok(cut.startsWith('### SEC-ONE-1 — First section\n'));
    assert.ok(cut.includes('#### Sub heading') && cut.includes('NOT-A-HEADING-1'));
    assert.ok(!cut.includes('SEC-EXT-1'));
    assert.equal(buf.subarray(s.prose[0], s.prose[1]).toString(), cut.slice(cut.indexOf('\n') + 1));
    const last = sec('BUG-LAST-1');
    assert.ok(!buf.subarray(last.bytes[0], last.bytes[1]).toString().includes('BUG-LAST-2'), 'a ### id after a ## id is its own entry');
  });
  test('list entries, mentions, pointers and clusters are reported apart', () => {
    assert.deepEqual(r.lists.map((e) => [e.code, e.status]), [['LIST-ONE-1', 'PLANNED'], ['LIST-DONE-1', 'COMPLETE'], ['GROUPED-ITEM-1', 'PARTIAL']]);
    assert.deepEqual(r.mentions.map((e) => e.code), ['MENTION-1']);
    assert.deepEqual(r.pointers.map((e) => e.code), ['SEC-ONE-1']);
    assert.deepEqual(r.clusters.map((c) => c.heading), ['SmartMemory Roadmap', 'Track A — ingest', 'Sub heading (stays inside)', 'Revision History']);
  });
  test('orphan plan: open entries with no folder, largest first', () => {
    const w = ws();
    mkdirSync(join(w.featuresDir, 'BUG-LAST-1'));
    const p = orphanPlan(r, w.featuresDir);
    assert.deepEqual(p.orphans.map((o) => o.code).sort(), ['GROUPED-ITEM-1', 'LIST-ONE-1', 'SEC-ONE-1']);
    assert.equal(p.orphans[0].code, 'SEC-ONE-1');
    assert.equal(p.counts.openWithFolder, 1);
  });
});

describe('migrateRoadmap on a narrative roadmap (COMP-ROADMAP-SILENT)', () => {
  test('zero named features from a non-empty roadmap throws, nothing written', () => {
    const w = ws();
    writeFileSync(join(w.root, 'ROADMAP.md'), ROADMAP);
    assert.throws(() => migrateRoadmap(w.root, { featuresDir: 'docs/features' }), (e) => e.code === 'ROADMAP_NO_FEATURES');
    assert.deepEqual(readdirSync(w.featuresDir), []);
  });
});

describe('fileNarrativeEntry / setNarrativeStatus / narrativeDrift', () => {
  const HEAD_RE = /^#{2,4}\s+\**([A-Z][A-Z0-9]*(?:-[A-Z0-9.]+)*-\d+)/gm; // roadmap_id.py's reader, same shape
  test('filing adds feature.json and only appended bytes; the id reads back', () => {
    const w = ws();
    const before = readFileSync(w.roadmapPath, 'utf8');
    const r = fileNarrativeEntry({ ...w, code: 'BUG-NEW-THING-1', title: 'A new bug', priority: 'P3', severity: 'LOW', kind: 'Bug',
      body: 'What is wrong: x.\n\nExpected: y.', cameFrom: 'UNIT-A-1', date: '2026-12-13' });
    const after = readFileSync(w.roadmapPath, 'utf8');
    assert.ok(after.startsWith(before), 'old bytes are a prefix');
    assert.ok(after.slice(before.length).startsWith('\n### BUG-NEW-THING-1 — A new bug\n\n**Status:** ' + BT + 'PLANNED' + BT + ' (filed 2026-12-13) · **Priority:** P3'));
    const fj = JSON.parse(readFileSync(r.featureJson, 'utf8'));
    assert.equal(fj.status, 'PLANNED');
    assert.equal(fj.source, 'roadmap-narrative');
    assert.equal(fj.roadmap.came_from, 'UNIT-A-1');
    assert.ok([...after.matchAll(HEAD_RE)].map((m) => m[1]).includes('BUG-NEW-THING-1'));
    const back = readNarrativeRoadmap(after).sections.find((e) => e.code === 'BUG-NEW-THING-1');
    assert.equal(back.status, 'PLANNED');
    assert.equal(back.priority, 'P3');
  });
  test('filing refuses an id already on the roadmap and a body with a heading; nothing written', () => {
    const w = ws();
    const before = readFileSync(w.roadmapPath, 'utf8');
    assert.throws(() => fileNarrativeEntry({ ...w, code: 'LIST-ONE-1', title: 't' }), (e) => e instanceof NarrativeWriteRefused && e.code === 'exists');
    assert.throws(() => fileNarrativeEntry({ ...w, code: 'BUG-X-1', title: 't', body: '## oops' }), (e) => e.code === 'bad-body');
    assert.equal(readFileSync(w.roadmapPath, 'utf8'), before);
    assert.deepEqual(readdirSync(w.featuresDir), []);
  });
  test('set-status flips feature.json and the Status line together, one line changed', () => {
    const w = ws();
    fileNarrativeEntry({ ...w, code: 'BUG-NEW-THING-1', title: 'A new bug', priority: 'P3', date: '2026-12-13' });
    const before = readFileSync(w.roadmapPath, 'utf8').split('\n');
    const r = setNarrativeStatus({ ...w, code: 'BUG-NEW-THING-1', status: 'COMPLETE', note: 'core abc123' });
    const after = readFileSync(w.roadmapPath, 'utf8').split('\n');
    assert.equal(before.length, after.length);
    const changed = after.map((l, i) => (l !== before[i] ? i : -1)).filter((i) => i >= 0);
    assert.deepEqual(changed, [r.line - 1]);
    assert.ok(after[r.line - 1].startsWith('**Status:** ' + BT + 'COMPLETE' + BT + ' (core abc123) (filed 2026-12-13)'));
    assert.equal(JSON.parse(readFileSync(r.featureJson, 'utf8')).status, 'COMPLETE');
    assert.deepEqual(narrativeDrift(w).drift, []);
  });
  test('a hand edit of the Status line is drift: reported, never overwritten', () => {
    const w = ws();
    fileNarrativeEntry({ ...w, code: 'BUG-NEW-THING-1', title: 'A new bug', date: '2026-12-13' });
    const hand = readFileSync(w.roadmapPath, 'utf8').replace(BT + 'PLANNED' + BT + ' (filed 2026-12-13)', BT + 'IN_PROGRESS' + BT + ' (filed 2026-12-13)');
    writeFileSync(w.roadmapPath, hand);
    const d = narrativeDrift(w).drift;
    assert.deepEqual(d.map((x) => [x.code, x.kind, x.roadmap, x.record]), [['BUG-NEW-THING-1', 'status-differs', 'IN_PROGRESS', 'PLANNED']]);
    assert.throws(() => setNarrativeStatus({ ...w, code: 'BUG-NEW-THING-1', status: 'COMPLETE' }), (e) => e.code === 'drift');
    assert.equal(readFileSync(w.roadmapPath, 'utf8'), hand);
    assert.equal(JSON.parse(readFileSync(join(w.featuresDir, 'BUG-NEW-THING-1', 'feature.json'), 'utf8')).status, 'PLANNED');
  });
});

describe('convertNarrative', () => {
  test('dry run counts, writes nothing', () => {
    const w = ws();
    const r = convertNarrative({ ...w, roadmapRel: 'docs/ROADMAP.md' });
    assert.equal(r.counts.total, 8);
    assert.equal(r.counts.closed, 2); // LIST-DONE-1 COMPLETE, BUG-LAST-2 PARKED with no plan
    assert.equal(r.counts.clean, 4);
    assert.deepEqual(r.counts.leftoverReasons, { 'unknown-status-word': 1, 'cluster-heading': 1 });
    assert.deepEqual(readdirSync(w.featuresDir), []);
  });
  test('write is additive and idempotent; the roadmap is never written; existing files are skipped', () => {
    const w = ws();
    mkdirSync(join(w.featuresDir, 'SEC-ONE-1'));
    writeFileSync(join(w.featuresDir, 'SEC-ONE-1', 'feature.json'), '{"code":"SEC-ONE-1","status":"PLANNED"}\n');
    const before = readFileSync(w.roadmapPath);
    const r = convertNarrative({ ...w, roadmapRel: 'docs/ROADMAP.md', write: true });
    assert.deepEqual(r.skipped, [{ code: 'SEC-ONE-1', file: 'feature.json', why: 'exists' }]);
    assert.equal(readFileSync(join(w.featuresDir, 'SEC-ONE-1', 'feature.json'), 'utf8'), '{"code":"SEC-ONE-1","status":"PLANNED"}\n');
    assert.ok(!existsSync(join(w.featuresDir, 'SEC-ONE-1', 'notes.md')), 'a folder that exists gets no notes.md');
    const fj = JSON.parse(readFileSync(join(w.featuresDir, 'LIST-ONE-1', 'feature.json'), 'utf8'));
    assert.equal(fj.legacyOrdinal, '0⭐');
    assert.equal(fj.status, 'PLANNED');
    assert.match(fj.source, /^docs\/ROADMAP\.md:5-5$/);
    const notes = readFileSync(join(w.featuresDir, 'BUG-LAST-1', 'notes.md'), 'utf8');
    assert.ok(notes.startsWith('## BUG-LAST-1\n') && notes.includes('Came from: SOME-UNIT-1'));
    assert.deepEqual(readFileSync(w.roadmapPath), before);
    assert.ok(!existsSync(join(w.featuresDir, 'LIST-DONE-1')), 'closed entries are not written');
    const again = convertNarrative({ ...w, roadmapRel: 'docs/ROADMAP.md', write: true });
    assert.equal(again.written.length, 0);
  });
});
