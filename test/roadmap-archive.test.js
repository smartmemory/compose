/**
 * roadmap-archive.test.js — cut closed entries to an archive, records, check.
 * COMP-ROADMAP-BLOCKS-1 clean-archive. No network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runArchive, checkRoadmap, planArchive, readEntries } from '../lib/roadmap-archive.js';

const ROADMAP = `# Roadmap

## Group

### AAA-1 — done one
**Status:** COMPLETE (2026-05-01)
**Depends On:** AAA-9
Body line.

---

### AAA-2 — open two
**Status:** PLANNED

### AAA-3 — closed parent
**Status:** COMPLETE

### AAA-4 — open child
**Status:** PLANNED
**Parent:** AAA-3

### AAA-5 — old stub
**Status:** COMPLETE (2026-03-01). Full deep-dive moved to [archive](archive/ROADMAP_ARCHIVE_OLD.md#aaa-5).

### Some cluster heading

### AAA-6 — killed
**Status:** KILLED (2026-06-01)
body

### AAA-7 — no status line
text
`;
const OLD = `# Old\n\n### AAA-5 — old stub\n**Status:** COMPLETE (2026-03-01)\nfull body\n`;

function setup() {
  const d = mkdtempSync(join(tmpdir(), 'rm-arch-'));
  mkdirSync(join(d, 'archive'));
  writeFileSync(join(d, 'ROADMAP.md'), ROADMAP);
  writeFileSync(join(d, 'archive', 'ROADMAP_ARCHIVE_OLD.md'), OLD);
  return d;
}

test('plan: closed entries move, open child keeps its parent, stubs split out', () => {
  const p = planArchive(ROADMAP);
  assert.deepEqual(p.move.map((e) => e.code), ['AAA-1', 'AAA-6']);
  assert.deepEqual(p.stubs.map((e) => e.code), ['AAA-5']);
  assert.deepEqual(p.kept.map((k) => [k.code, k.children]), [['AAA-3', ['AAA-4']]]);
});

test('first archive creates its directory only on write, leaves open entries and names closed table rows', t => {
  const dir = mkdtempSync(join(tmpdir(), 'test_archive_first_'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const roadmapPath = join(dir, 'ROADMAP.md');
  const archiveDir = join(dir, 'docs', 'archive');
  const args = { roadmapPath, archiveDir, date: '2026-12-27' };
  const table = '| # | Feature | Item | Status |\n|---|---|---|---|\n| 1 | AR-3 | Closed row | COMPLETE |';
  const text = `# Roadmap\n\n## Features\n\n${table}\n\n### AR-1 — Open\n**Status:** PLANNED\n\n### AR-2 — Closed\n**Status:** COMPLETE\n`;
  writeFileSync(roadmapPath, text);
  const preview = runArchive({ ...args, dryRun: true });
  assert.equal(preview.summary.closedTableRows, 1);
  assert.equal(preview.summary.moved, 1);
  assert.equal(existsSync(archiveDir), false);
  assert.equal(readFileSync(roadmapPath, 'utf8'), text);
  const applied = runArchive(args);
  assert.equal(applied.proof.ok, true);
  assert.equal(applied.summary.moved, 1);
  assert.match(readFileSync(applied.summary.file, 'utf8'), /AR-2/);
  assert.ok(readFileSync(roadmapPath, 'utf8').includes(table));
  assert.match(readFileSync(roadmapPath, 'utf8'), /AR-1/);
  assert.equal(runArchive(args).summary.moved, 0);
});

test('archive: pure cut, byte-equal text, no loss, records, idempotent', () => {
  const d = setup();
  const res = runArchive({ roadmapPath: join(d, 'ROADMAP.md'), archiveDir: join(d, 'archive'), date: '2026-11-29' });
  assert.equal(res.proof.ok, true, res.proof.line);
  assert.equal(res.summary.moved, 2);
  const after = readFileSync(join(d, 'ROADMAP.md'), 'utf-8');
  assert.ok(after.includes('### AAA-2') && after.includes('### AAA-3') && after.includes('### AAA-4'));
  assert.ok(!after.includes('### AAA-1') && !after.includes('### AAA-5') && !after.includes('### AAA-6'));
  const orig = new Map(readEntries(ROADMAP).entries.map((e) => [e.code, e.text]));
  const arch = readEntries(readFileSync(res.summary.file, 'utf-8')).entries;
  for (const e of arch) assert.equal(e.text, orig.get(e.code));
  const rec = JSON.parse(readFileSync(join(d, 'archive', 'ROADMAP_ARCHIVE_RECORDS.json'), 'utf-8'));
  const r1 = rec.records.find((r) => r.code === 'AAA-1');
  assert.equal(r1.source.file, 'ROADMAP_ARCHIVE_2026-11-29_closed-entries.md');
  assert.deepEqual(r1.links.depends_on, ['AAA-9']);
  assert.deepEqual(r1.dates.status_line, ['2026-05-01']);
  assert.equal(rec.pointers.length, 1);
  assert.match(rec._header.source_of_truth, /text archive/);
  // second run moves nothing and rewrites the records identically
  const before = readFileSync(join(d, 'archive', 'ROADMAP_ARCHIVE_RECORDS.json'), 'utf-8');
  const again = runArchive({ roadmapPath: join(d, 'ROADMAP.md'), archiveDir: join(d, 'archive'), date: '2026-11-29' });
  assert.equal(again.summary.moved, 0);
  assert.equal(readFileSync(join(d, 'archive', 'ROADMAP_ARCHIVE_RECORDS.json'), 'utf-8'), before);
});

test('check: refuses no-status-line and an id duplicated across roadmap and archive', () => {
  const d = setup();
  writeFileSync(join(d, 'archive', 'ROADMAP_ARCHIVE_X.md'), '# X\n\n### AAA-2 — dup\n**Status:** COMPLETE\n');
  const f = checkRoadmap({ roadmapPath: join(d, 'ROADMAP.md'), archiveDir: join(d, 'archive') });
  const reasons = f.map((x) => x.reason).sort();
  assert.deepEqual(reasons, ['duplicate-id-across', 'duplicate-id-across', 'no-status-line']); // AAA-2 (X), AAA-5 stub (OLD)
  assert.ok(f.every((x) => x.line > 0));
});
