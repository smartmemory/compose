/**
 * roadmap-narrative.test.js — SM-ROADMAP-RECORDS-1: the narrative roadmap reader, the records writer, the converter, and
 * the migrator's silent no-op. Fixture lines are the real SmartMemory shapes (### X — T, ## BUG-X, ### X - T, list items).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

import { readNarrativeRoadmap, orphanPlan, statusWord } from '../lib/roadmap-narrative-read.js';
import { fileNarrativeEntry, setNarrativeStatus, narrativeDrift, NarrativeWriteRefused } from '../lib/roadmap-narrative-write.js';
import { convertNarrative, firstSentenceTitle } from '../lib/roadmap-narrative-convert.js';
import { migrateRoadmap } from '../lib/migrate-roadmap.js';
import { validateFeature, loadValidationContext, loadFeatureContext, effectiveStatus } from '../lib/feature-validator.js';
import { resolveStatusSource } from '../lib/roadmap-config.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { checkoutRepoFile } from './helpers/smart-memory-checkout.js';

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
    assert.ok(after.slice(before.length).startsWith('\n## Unsorted / filed\n\n### BUG-NEW-THING-1 — A new bug\n\n**Status:** ' + BT + 'PLANNED' + BT + ' (filed 2026-12-13) · **Priority:** P3'));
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
  test('a converted record passes the feature.json check; an unknown key in source is still reported', async () => {
    const w = ws();
    convertNarrative({ ...w, roadmapRel: 'docs/ROADMAP.md', write: true, statusSource: 'record', docsSha: 'abc' });
    const file = join(w.featuresDir, 'SEC-ONE-1', 'feature.json');
    const record = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(Object.keys(record.source), ['code', 'docs_sha', 'roadmap', 'lines']);
    const sourceFindings = async () => (await validateFeature(w.root, 'SEC-ONE-1')).findings
      .filter((f) => f.kind === 'FEATURE_JSON_SCHEMA_VIOLATION');
    assert.deepEqual(await sourceFindings(), []);
    writeFileSync(file, JSON.stringify({ ...record, source: { ...record.source, extra: 'x' } }));
    assert.ok((await sourceFindings()).some((f) => f.detail.includes('/source')));
  });
  test('write is additive and idempotent; the roadmap is never written; existing files are skipped', () => {
    const w = ws();
    mkdirSync(join(w.featuresDir, 'SEC-ONE-1'));
    writeFileSync(join(w.featuresDir, 'SEC-ONE-1', 'feature.json'), '{"code":"SEC-ONE-1","status":"PLANNED"}\n');
    const before = readFileSync(w.roadmapPath);
    const r = convertNarrative({ ...w, roadmapRel: 'docs/ROADMAP.md', write: true, statusSource: 'record' });
    assert.deepEqual(r.skipped, [{ code: 'SEC-ONE-1', file: 'feature.json', why: 'exists' }]);
    assert.equal(readFileSync(join(w.featuresDir, 'SEC-ONE-1', 'feature.json'), 'utf8'), '{"code":"SEC-ONE-1","status":"PLANNED"}\n');
    assert.ok(!existsSync(join(w.featuresDir, 'SEC-ONE-1', 'notes.md')), 'a folder that exists gets no notes.md');
    const fj = JSON.parse(readFileSync(join(w.featuresDir, 'LIST-ONE-1', 'feature.json'), 'utf8'));
    assert.equal(fj.legacyOrdinal, '0⭐');
    assert.equal(fj.status, 'PLANNED');
    assert.deepEqual(fj.source, { code: 'LIST-ONE-1', docs_sha: 'unknown', roadmap: 'docs/ROADMAP.md', lines: '5-5' });
    const notes = readFileSync(join(w.featuresDir, 'BUG-LAST-1', 'notes.md'), 'utf8');
    assert.ok(notes.split('\n')[2] === '## BUG-LAST-1' && notes.includes('Came from: SOME-UNIT-1'));
    assert.deepEqual(readFileSync(w.roadmapPath), before);
    assert.ok(!existsSync(join(w.featuresDir, 'LIST-DONE-1')), 'closed entries are not written');
    const again = convertNarrative({ ...w, roadmapRel: 'docs/ROADMAP.md', write: true, statusSource: 'record' });
    assert.equal(again.written.length, 0);
  });
});

describe('convertNarrative r1 (H1, L1, L2, M5)', () => {
  const rel = 'docs/ROADMAP.md';
  const seed = (w, code, status, extra = {}) => {
    mkdirSync(join(w.featuresDir, code), { recursive: true });
    writeFileSync(join(w.featuresDir, code, 'feature.json'), JSON.stringify({ code, status, owner: 'keep-me', ...extra }, null, 2) + '\n');
  };
  const fjOf = (w, code) => JSON.parse(readFileSync(join(w.featuresDir, code, 'feature.json'), 'utf8'));
  test('H1 narrative: roadmap text status is copied into an existing feature.json, nothing else touched; control: record leaves it', () => {
    const w = ws();
    seed(w, 'SEC-ONE-1', 'PLANNED');
    const rec = convertNarrative({ ...w, roadmapRel: rel, write: true, statusSource: 'record', docsSha: 'abc' });
    assert.equal(fjOf(w, 'SEC-ONE-1').status, 'PLANNED', 'record: converter never writes status');
    assert.equal(rec.counts.statusSynced, 0);
    const nar = convertNarrative({ ...w, roadmapRel: rel, write: true, statusSource: 'narrative', docsSha: 'abc' });
    assert.deepEqual(fjOf(w, 'SEC-ONE-1'), { code: 'SEC-ONE-1', status: 'IN_PROGRESS', owner: 'keep-me' });
    assert.deepEqual(nar.synced, [{ code: 'SEC-ONE-1', from: 'PLANNED', to: 'IN_PROGRESS' }]);
    assert.equal(convertNarrative({ ...w, roadmapRel: rel, write: true }).synced.length, 0, 'default is narrative and a rerun changes nothing');
  });
  test('H1 unknown status_source is narrative with one WARNING', () => {
    const warns = []; const orig = console.warn; console.warn = (m) => warns.push(m);
    try { assert.equal(resolveStatusSource('bogus'), 'narrative'); assert.equal(resolveStatusSource(undefined), 'narrative'); assert.equal(resolveStatusSource('record'), 'record'); }
    finally { console.warn = orig; }
    assert.equal(warns.length, 1);
  });
  test('H1 effectiveStatus: narrative text wins over feature.json, record keeps feature.json', () => {
    for (const [mode, want] of [['narrative', 'IN_PROGRESS'], ['record', 'PLANNED']]) {
      const w = ws();
      mkdirSync(join(w.root, '.compose'), { recursive: true });
      writeFileSync(join(w.root, '.compose', 'compose.json'), JSON.stringify({ roadmap: { narrative: true, status_source: mode }, paths: { features: 'docs/features', docs: 'docs' } }));
      seed(w, 'SEC-ONE-1', 'PLANNED');
      const ctx = loadValidationContext(w.root, { roadmapPath: w.roadmapPath });
      assert.equal(effectiveStatus(loadFeatureContext(w.root, 'SEC-ONE-1', ctx), ctx), want, mode);
    }
  });
  test('L1 feature.json is create-only at write time and written.tsv lists code, path, sha256; --codes and --limit select', () => {
    const w = ws(), out = join(w.root, 'out');
    const r = convertNarrative({ ...w, roadmapRel: rel, write: true, docsSha: 'abc', outDir: out, codes: ['LIST-ONE-1', 'BUG-LAST-1', 'SEC-ONE-1'], limit: 2 });
    assert.equal(r.counts.selected, 2);
    const rows = readFileSync(join(out, 'written.tsv'), 'utf8').trim().split('\n');
    assert.equal(rows[0], 'code\tpath\tsha256');
    assert.ok(rows.length > 1);
    for (const row of rows.slice(1)) {
      const [, p, h] = row.split('\t');
      assert.equal(createHash('sha256').update(readFileSync(p)).digest('hex'), h);
    }
    assert.ok(!existsSync(join(w.featuresDir, 'LIST-ONE-1')), 'limit 2 cut the third selected code');
    assert.ok(existsSync(join(w.featuresDir, 'BUG-LAST-1')) && existsSync(join(w.featuresDir, 'SEC-ONE-1')));
    assert.ok(!existsSync(join(w.featuresDir, 'GROUPED-ITEM-1')), 'unselected code not written');
    // positive control for create-only: a file that appears after classification is not overwritten
    const w2 = ws();
    const mod = convertNarrative({ ...w2, roadmapRel: rel });
    assert.ok(mod.written.length > 0);
    mkdirSync(join(w2.featuresDir, 'LIST-ONE-1'), { recursive: true });
    writeFileSync(join(w2.featuresDir, 'LIST-ONE-1', 'feature.json'), 'HAND');
    convertNarrative({ ...w2, roadmapRel: rel, write: true });
    assert.equal(readFileSync(join(w2.featuresDir, 'LIST-ONE-1', 'feature.json'), 'utf8'), 'HAND');
  });
  test('L2 notes.md opens with the snapshot line', () => {
    const w = ws();
    convertNarrative({ ...w, roadmapRel: rel, write: true, docsSha: 'deadbeef' });
    const notes = readFileSync(join(w.featuresDir, 'BUG-LAST-1', 'notes.md'), 'utf8');
    assert.equal(notes.split('\n')[0], 'Snapshot of docs/ROADMAP.md at deadbeef; the roadmap text wins.');
    assert.ok(notes.includes('## BUG-LAST-1'));
  });
  test('M5 a leftover is never given a status, even when it has a feature.json', () => {
    const w = ws();
    const left = convertNarrative({ ...w, roadmapRel: rel }).leftovers.map((l) => l.code);
    assert.ok(left.length >= 2, 'fixture has leftovers: ' + left);
    for (const c of left) seed(w, c, 'PLANNED');
    const r = convertNarrative({ ...w, roadmapRel: rel, write: true, statusSource: 'narrative' });
    for (const c of left) assert.equal(fjOf(w, c).status, 'PLANNED', c);
    assert.ok(!r.synced.some((s) => left.includes(s.code)));
    assert.ok(!r.written.some((x) => left.includes(x.code)));
  });
});

describe('L3 land_precheck.filed_bugs finds an id filed through fileNarrativeEntry', () => {
  const PRECHECK = process.env.NARRATIVE_TEST_LAND_PRECHECK || checkoutRepoFile('claude', 'scripts', 'land_precheck.py');
  test('scratch repo', (t) => {
    const py = spawnSync('python3', ['--version']);
    if (py.error || !PRECHECK || !existsSync(PRECHECK)) { console.warn('WARNING L3 skipped: python3 or land_precheck.py missing'); return t.skip(py.error ? 'python3 missing' : 'no land_precheck.py on this machine'); }
    const w = ws();
    execFileSync('git', ['init', '-q'], { cwd: w.root });
    fileNarrativeEntry({ roadmapPath: w.roadmapPath, featuresDir: w.featuresDir, code: 'BUG-FILED-VIA-TOOL-1', title: 'Filed by tool', status: 'PLANNED', priority: 'P2', cameFrom: 'UNIT-X-1' });
    const unit = join(w.root, 'unit'); mkdirSync(unit);
    writeFileSync(join(unit, 'filed-review-a.md'), 'Filed: HIGH-1 -> BUG-FILED-VIA-TOOL-1\n');
    const prog = 'import sys,json; sys.path.insert(0, sys.argv[1]); import land_precheck as p; print(json.dumps(p.filed_bugs(sys.argv[2], "review-a.md", roadmap=sys.argv[3])))';
    const run = (roadmap) => JSON.parse(spawnSync('python3', ['-I', '-c', prog, dirname(PRECHECK), unit, roadmap], { encoding: 'utf8' }).stdout);
    assert.deepEqual(run(w.roadmapPath), [['BUG-FILED-VIA-TOOL-1'], null]);
    // positive control: an id that was not filed is reported absent
    writeFileSync(join(unit, 'filed-review-a.md'), 'Filed: HIGH-1 -> BUG-NEVER-FILED-1\n');
    const [ids, why] = run(w.roadmapPath);
    assert.deepEqual(ids, []); assert.match(why, /BUG-NEVER-FILED-1/);
  });
});

describe('record description from the title (ROADMAP-MIGRATE-1 step 4)', () => {
  const rel = 'docs/ROADMAP.md';
  test('firstSentenceTitle skips label lines, caps at 120', () => {
    const p = '\n**Status:** PLANNED. **Severity:** MEDIUM.\n\nCame from: X-1\n\nA personal derivative stays readable. More text.\n';
    assert.equal(firstSentenceTitle(p), 'A personal derivative stays readable.');
    assert.equal(firstSentenceTitle('**Status:** PLANNED\n'), '');
    assert.ok(firstSentenceTitle('word '.repeat(60)).length <= 120);
  });
  test('converter: heading title wins; id-only heading falls back to first prose sentence', () => {
    const text = ['# R', '', '### TT-ONE-1 — Real title', '', '**Status:** PLANNED', '', 'Prose.', '', '## BUG-NOTITLE-1', '', '**Status:** PLANNED', '', 'Came from: U-1', '', 'The thing is broken for users. Second.', ''].join('\n');
    const w = ws(text);
    convertNarrative({ ...w, roadmapRel: rel, write: true, statusSource: 'record' });
    const d = (c) => JSON.parse(readFileSync(join(w.featuresDir, c, 'feature.json'), 'utf8')).description;
    assert.equal(d('TT-ONE-1'), 'Real title');
    assert.equal(d('BUG-NOTITLE-1'), 'The thing is broken for users.');
  });
  test('fill pass: only description, only when it equals the code; dry run writes nothing; positive control untouched', () => {
    const text = ['# R', '', '## BUG-FILL-1', '', '**Status:** PLANNED', '', 'Fill me from prose. Two.', '', '## BUG-KEEP-1', '', '**Status:** PLANNED', '', 'Other prose.', ''].join('\n');
    const w = ws(text);
    for (const [c, desc] of [['BUG-FILL-1', 'BUG-FILL-1'], ['BUG-KEEP-1', 'Hand written']]) {
      mkdirSync(join(w.featuresDir, c));
      writeFileSync(join(w.featuresDir, c, 'feature.json'), JSON.stringify({ code: c, description: desc, status: 'IN_PROGRESS', extra: { a: 1 } }, null, 2) + '\n');
    }
    const p = (c) => join(w.featuresDir, c, 'feature.json');
    const before = readFileSync(p('BUG-FILL-1'), 'utf8');
    const dry = convertNarrative({ ...w, roadmapRel: rel, statusSource: 'record', fillDescriptions: true });
    assert.equal(dry.counts.descriptionsFilled, 1);
    assert.equal(readFileSync(p('BUG-FILL-1'), 'utf8'), before);
    convertNarrative({ ...w, roadmapRel: rel, write: true, statusSource: 'record', fillDescriptions: true });
    const fj = JSON.parse(readFileSync(p('BUG-FILL-1'), 'utf8'));
    assert.equal(fj.description, 'Fill me from prose.');
    assert.equal(fj.status, 'IN_PROGRESS');
    assert.deepEqual(fj.extra, { a: 1 });
    assert.equal(JSON.parse(readFileSync(p('BUG-KEEP-1'), 'utf8')).description, 'Hand written');
  });
  test('compose roadmap file sets description from --title', () => {
    const w = ws('# R\n');
    fileNarrativeEntry({ ...w, code: 'BUG-FILED-1', title: 'Filed title', priority: 'P2' });
    assert.equal(JSON.parse(readFileSync(join(w.featuresDir, 'BUG-FILED-1', 'feature.json'), 'utf8')).description, 'Filed title');
  });
});
