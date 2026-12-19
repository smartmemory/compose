// Verify the reader against real project files, including provenance and archived edges.
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { capture, documentAt } from '../lib/roadmap-reader/snapshot.js';
import { catalog, dependencyPlan } from '../src/components/roadmap/reader/model.js';
import { readRevisions, historyHead } from '../lib/roadmap-reader/history.js';

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'compose-reader-coverage-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['.compose/data', 'docs/features/SHIP-1', 'docs/archive'])
    mkdirSync(join(root, dir), { recursive: true });
  const put = (file, data) => writeFileSync(join(root, file), typeof data === 'string' ? data : JSON.stringify(data));
  put('.compose/compose.json', {
    paths: { roadmap: 'docs/ROADMAP.md' },
    roadmap: { narrative: true, status_source: 'record' },
  });
  return { root, put };
}
const section = (code, status = 'PLANNED', deps = '') =>
  '### ' + code + ' — Title\n**Status:** ' + status + '\n' + (deps ? '**Depends On:** ' + deps + '\n' : '') + '\n';

test('actual revision covers record-only and evidence changes; typed links and exact lowercase suffixes survive', (t) => {
  const { root, put } = project(t);
  put('docs/ROADMAP.md', section('SHIP-1') + section('LIB-1') + section('LIB-1a', 'COMPLETE'));
  const update = (status) =>
    put('docs/features/SHIP-1/feature.json', {
      code: 'SHIP-1',
      status,
      links: [{ kind: 'depends_on', to_code: 'LIB-1a' }],
    });
  update('PLANNED');
  const a = capture(root).data;
  assert.deepEqual(a.features.find((f) => f.id === 'SHIP-1').depends_on, ['LIB-1a']);
  assert.ok(a.features.some((f) => f.id === 'LIB-1a'));
  assert.equal(capture(root).data.revision, a.revision);
  update('COMPLETE');
  const b = capture(root).data;
  assert.notEqual(a.revision, b.revision);
  assert.equal(a.roadmapRevision, b.roadmapRevision);
  put('docs/features/SHIP-1/design.md', 'Changed only a design');
  assert.notEqual(capture(root).data.revision, b.revision);
});

test('only unambiguous archived completions discharge prerequisites; keep source and active scope separate', (t) => {
  const { root, put } = project(t);
  put('docs/ROADMAP.md', section('SHIP-1', 'PLANNED', 'OLD-1') + section('OPEN-1', 'PLANNED', 'OLD-2, OLD-3'));
  put(
    'docs/archive/ROADMAP_ARCHIVE_first.md',
    section('OLD-1', 'COMPLETE') + section('OLD-2', 'SUPERSEDED') + section('OLD-3', 'COMPLETE'),
  );
  put('docs/archive/ROADMAP_ARCHIVE_later.md', section('OLD-3', 'KILLED'));
  const snapshot = capture(root),
    d = snapshot.data;
  assert.equal(d.features.length, 2);
  assert.deepEqual(
    d.references.map((f) => f.id),
    ['OLD-1'],
  );
  assert.match(documentAt(snapshot, 'OLD-1', 'entry').text, /COMPLETE/);
  const index = catalog([...d.features, ...d.references]);
  assert.equal(dependencyPlan(index, 'SHIP-1').steps, 1);
  assert.equal(dependencyPlan(index, 'OPEN-1').steps, null);
});

test('older history continues at the captured baseline without skipping a boundary', (t) => {
  const { root, put } = project(t);
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-C',
        root,
        '-c',
        'user.name=Reader',
        '-c',
        'user.email=reader@example.org',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { env: { PATH: process.env.PATH, HOME: root } },
    );
  git('init', '-q');
  for (let i = 0; i < 4; i++) {
    put('docs/ROADMAP.md', section('SHIP-1', i % 2 ? 'PLANNED' : 'BLOCKED'));
    git('add', 'docs/ROADMAP.md');
    git('commit', '-qm', 'revision ' + i);
  }
  const path = join(root, 'docs/ROADMAP.md');
  const first = readRevisions(path, historyHead(path), 2);
  assert.equal(first.length, 2);
  const next = readRevisions(path, first.at(-1).sha, 3);
  assert.equal(next.length, 3);
  assert.equal(first[0].base, next[0].sha);
  assert.equal(next[0].changes[0].after.status, 'BLOCKED');
});

test('indented entries, explicit None, evidence links and graph-only prerequisites stay distinct', (t) => {
  const { root, put } = project(t);
  put(
    'docs/ROADMAP.md',
    section('SHIP-1') +
      section('OTHER-1', 'PLANNED', 'None (LIB-1a complete)') +
      section('LINK-1', 'PLANNED', 'LIB-1a (see \x60units/AUX-2/spec.md\x60)') +
      '\n    - **LIB-1a** \x60COMPLETE\x60 — Pipeline\n' +
      section('RUN-1'),
  );
  put(
    'docs/roadmap-graph.html',
    [
      'const edges = [',
      "  { source: 'RUN-1', target: 'SHIP-1', type: 'dep' },",
      "  { source: 'SHIP-1', target: 'RUN-1', type: 'concurrent' },",
      "  { source: 'RUN-1', target: 'OTHER-1', type: 'dep' },",
      "// { source: 'SHIP-1', target: 'RUN-1', type: 'dep' },",
      "  { source: 'LIB-1a', target: 'RUN-1', type: 'dep' },",
      '];',
    ].join('\n'),
  );
  const snap = capture(root),
    idx = catalog(snap.data.features);
  assert.equal(idx.byId.get('LIB-1a').status, 'COMPLETE');
  assert.match(documentAt(snap, 'LIB-1a', 'entry').text, /Pipeline/);
  assert.deepEqual(idx.byId.get('LINK-1').depends_on, ['LIB-1a']);
  assert.deepEqual(idx.byId.get('SHIP-1').depends_on, ['RUN-1']);
  assert.deepEqual(idx.byId.get('RUN-1').depends_on, []);
  assert.deepEqual(idx.byId.get('OTHER-1').depends_on, []);
  assert.equal(dependencyPlan(idx, 'OTHER-1').steps, null);
  assert.equal(snap.data.graph.added, 1);
  assert.equal(snap.data.graph.unmatched.length, 1);
});

test('legacy archive entries need explicit completion and cannot override a reopened record', (t) => {
  const { root, put } = project(t);
  put('docs/ROADMAP.md', section('LIVE-1', 'PLANNED', 'OLD-1, OLD-2, SHIP-1'));
  put('docs/features/SHIP-1/feature.json', { code: 'SHIP-1', status: 'PLANNED' });
  put(
    'docs/archive/ROADMAP_ARCHIVE_first.md',
    '### Feature: Earlier work (OLD-1)\n\n**Status:** ✅ COMPLETE\n\n- ✅ **OLD-2**: Task — COMPLETE (2026-02-15)\n' +
      section('SHIP-1', 'COMPLETE'),
  );
  assert.deepEqual(
    capture(root).data.references.map((f) => f.id),
    ['OLD-1', 'OLD-2'],
  );
});

test('migration inventory distinguishes live and historical gaps, schema exceptions and disputed links', async (t) => {
  const { migrationAudit } = await import('../scripts/roadmap-migration-audit.mjs');
  const { root, put } = project(t);
  put(
    'docs/ROADMAP.md',
    section('SHIP-1', 'PLANNED', 'GAP-1') +
      section('LIB-1a') +
      section('HOLD-1', 'PARKED') +
      section('DONE-1', 'COMPLETE'),
  );
  put('docs/features/SHIP-1/feature.json', { code: 'SHIP-1', status: 'PLANNED', depends_on: [] });
  const before = capture(root).data;
  const report = migrationAudit(before);
  assert.equal(report.matching, 1);
  assert.equal(report.missing.current[0].idCompatible, false);
  assert.equal(report.missing.parked[0].id, 'HOLD-1');
  assert.equal(report.missing.historical[0].id, 'DONE-1');
  assert.equal(report.conflicts[0].id, 'SHIP-1');
  assert.equal(report.unresolved[0].prerequisite, 'GAP-1');
  assert.equal(capture(root).data.revision, before.revision);
});
