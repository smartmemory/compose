/**
 * roadmap-live-records-fix-r1.test.js — COMP-ROADMAP-RECORDS-LOADER-1 fix r1 (review HIGH 1, MEDIUM 1, 2, 4, 5, 6).
 * Every workspace is a temp folder holding a COPY of a small roadmap; the real ROADMAP.md is never touched.
 * Mechanism asserted: a records destination equal to an input under any spelling (relative, `..`, symlink, hard link,
 * letter case) or a non-generated file is refused before anything is staged, with the source bytes unchanged, in the
 * route and in the snapshot CLI; the route reloads a records file replaced with a tied mtime; the fingerprint names the
 * source; a table roadmap is declined by name; live links use the live workspace; dotted dependencies are kept.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, appendFileSync, rmSync, statSync, symlinkSync, linkSync, utimesSync, existsSync, readdirSync, copyFileSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { liveRecordsConfig, ensureLiveRecords, buildLiveRecords, UnsupportedRoadmapError } from '../lib/roadmap-live-records.js';
import { attachRoadmapMapRoutes, resolveRoadmapRecords } from '../server/roadmap-map-routes.js';
import { RecordsWriteRefused } from '../lib/roadmap-safe-write.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROADMAP = `# Roadmap

## Active Development

### FEAT-ONE-1 — First feature
**Status:** PLANNED
**Depends On:** CORE-2.0-DOTTED-1.

### CORE-2.0-DOTTED-1 — A dotted id
**Status:** COMPLETE
`;
const WORK_MAP = `| # | Block | State | Next | Waits on | Source |\n|---|---|---|---|---|---|\n| 1 | Features | ACTIVE | x | y | z |\n`;
const quiet = () => {};
const sha = (p) => createHash('sha1').update(readFileSync(p)).digest('hex');
const tmpDirs = [];

/** A temp project: docs/ROADMAP.md (a copy), the work map side files, and .compose/compose.json from `cfg`. */
function project(cfg = { paths: { roadmap: 'docs/ROADMAP.md' } }, text = ROADMAP) {
  const ws = mkdtempSync(join(tmpdir(), 'roadmap-fix-r1-'));
  tmpDirs.push(ws);
  for (const d of ['docs', '.compose', 'smart-memory-ops/status', 'smart-memory-ops/units', 'smart-memory-ops/queues']) mkdirSync(join(ws, d), { recursive: true });
  writeFileSync(join(ws, 'docs', 'ROADMAP.md'), text);
  writeFileSync(join(ws, 'smart-memory-ops/status/work-map.md'), WORK_MAP);
  writeFileSync(join(ws, 'smart-memory-ops/status/work-map.blocks.json'), JSON.stringify({ 1: { roadmap: ['FEAT-', 'CORE-'] } }));
  writeFileSync(join(ws, '.compose', 'compose.json'), JSON.stringify(cfg));
  return ws;
}
const withRecords = (records) => project({ paths: { roadmap: 'docs/ROADMAP.md' }, roadmap: { records } });

async function serve(ws, fn) {
  const app = express();
  attachRoadmapMapRoutes(app, { getRoot: () => ws, warn: quiet });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try { return await fn(`http://127.0.0.1:${server.address().port}`); } finally { server.close(); }
}
const caseInsensitiveDisk = (() => {
  const d = mkdtempSync(join(tmpdir(), 'roadmap-case-'));
  try { writeFileSync(join(d, 'A'), ''); return existsSync(join(d, 'a')); } finally { rmSync(d, { recursive: true, force: true }); }
})();

after(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }); });

describe('HIGH 1: a records destination that is an input is refused, the source untouched', () => {
  const spellings = [
    ['the same relative path', () => 'docs/ROADMAP.md', null],
    ['a ../ spelling', () => 'docs/../docs/./ROADMAP.md', null],
    ['an absolute path', (ws) => join(ws, 'docs', 'ROADMAP.md'), null],
    ['a symlink to the source', () => '.compose/link.md', (ws) => symlinkSync(join(ws, 'docs', 'ROADMAP.md'), join(ws, '.compose', 'link.md'))],
    ['a symlinked folder', () => 'alias/ROADMAP.md', (ws) => symlinkSync(join(ws, 'docs'), join(ws, 'alias'))],
    ['a hard link to the source', () => '.compose/hard.md', (ws) => linkSync(join(ws, 'docs', 'ROADMAP.md'), join(ws, '.compose', 'hard.md'))],
    ['the work map', () => 'smart-memory-ops/status/work-map.md', null],
    ['inside the units folder', () => 'smart-memory-ops/units/x.json', null],
    ...(caseInsensitiveDisk ? [['other letter case', () => 'docs/roadmap.md', null]] : []),
  ];
  for (const [name, rec, setup] of spellings) {
    test(`route refuses ${name}`, async () => {
      const ws = withRecords('PLACEHOLDER');
      writeFileSync(join(ws, '.compose', 'compose.json'), JSON.stringify({ paths: { roadmap: 'docs/ROADMAP.md' }, roadmap: { records: rec(ws) } }));
      if (setup) setup(ws);
      const src = join(ws, 'docs', 'ROADMAP.md');
      const before = sha(src);
      await serve(ws, async (base) => {
        const r = await fetch(`${base}/api/roadmap/map`);
        assert.equal(r.status, 409);
        assert.match((await r.json()).error, /refused to write/);
      });
      assert.equal(sha(src), before, 'source bytes unchanged');
      assert.equal(readFileSync(src, 'utf8'), ROADMAP);
      assert.deepEqual(readdirSync(join(ws, 'docs')).filter((n) => n.includes('.tmp-')), [], 'nothing staged');
    });
  }

  test('an existing records-only file is never made a writable destination once a text roadmap is declared', () => {
    const ws = withRecords('hand/records.json');
    mkdirSync(join(ws, 'hand'));
    const hand = JSON.stringify({ records: [{ id: '1', level: 'block' }] });
    writeFileSync(join(ws, 'hand', 'records.json'), hand);
    assert.throws(() => ensureLiveRecords(liveRecordsConfig(ws, { warn: quiet }), { warn: quiet }), RecordsWriteRefused);
    assert.equal(readFileSync(join(ws, 'hand', 'records.json'), 'utf8'), hand);
  });

  test('a fresh separate destination is written, and its own output is replaced on the next build', () => {
    const ws = withRecords('out/records.json');
    const cfg = liveRecordsConfig(ws, { warn: quiet });
    assert.equal(ensureLiveRecords(cfg, { warn: quiet }).rebuilt, true);
    appendFileSync(join(ws, 'docs', 'ROADMAP.md'), '\n### FEAT-NEW-1 — New\n**Status:** PLANNED\n');
    assert.equal(ensureLiveRecords(cfg, { warn: quiet }).rebuilt, true);
  });

  test('snapshot CLI refuses --out equal to an input under any spelling, before reading git', () => {
    const root = mkdtempSync(join(tmpdir(), 'roadmap-cli-'));
    tmpDirs.push(root);
    mkdirSync(join(root, 'smart-memory-docs', 'docs'), { recursive: true });
    mkdirSync(join(root, 'smart-memory-ops', 'status'), { recursive: true });
    const src = join(root, 'smart-memory-docs', 'docs', 'ROADMAP.md');
    writeFileSync(src, ROADMAP);
    symlinkSync(src, join(root, 'link.md'));
    const before = sha(src);
    const outs = [src, join(root, 'smart-memory-docs', 'x', '..', 'docs', 'ROADMAP.md'), join(root, 'link.md'),
      ...(caseInsensitiveDisk ? [join(root, 'smart-memory-docs', 'docs', 'roadmap.md')] : [])];
    for (const out of outs) {
      const r = spawnSync(process.execPath, [join(REPO, 'scripts', 'roadmap-test-slice-build.mjs'), '--root', root, '--out', out], { encoding: 'utf8' });
      assert.equal(r.status, 2, `${out}: ${r.stderr}`);
      assert.match(r.stderr, /roadmap test slice: refused to write/);
    }
    assert.equal(sha(src), before);
  });
});

describe('MEDIUM 1, 2: what the cache serves', () => {
  test('N11: an edit shows after reload when the rebuilt records file keeps the old mtime', async () => {
    const ws = project();
    const cfg = liveRecordsConfig(ws, { warn: quiet });
    const T = 1_700_000_000; // whole seconds: the tie is exact on every disk
    ensureLiveRecords(cfg, { warn: quiet });
    utimesSync(cfg.records, T, T);
    await serve(ws, async (base) => {
      const first = await (await fetch(`${base}/api/roadmap/map?block=1`)).json();
      assert.equal(first.children.length, 2);
      appendFileSync(join(ws, 'docs', 'ROADMAP.md'), '\n### FEAT-NEW-1 — New\n**Status:** PLANNED\n');
      assert.equal(ensureLiveRecords(cfg, { warn: quiet }).rebuilt, true); // rebuilt outside the route, as another producer would
      utimesSync(cfg.records, T, T);
      assert.equal(statSync(cfg.records).mtimeMs, T * 1000, 'mtime tied');
      const second = await (await fetch(`${base}/api/roadmap/map?block=1`)).json();
      assert.ok(second.children.some((c) => c.id === 'FEAT-NEW-1'));
      assert.equal(second.children.length, 3);
    });
  });

  test('an external records file replaced with a tied mtime is reread', async () => {
    const ws = project({ roadmap: { records: 'r.json' } });
    const live = withRecords('out/records.json');
    const cfg = liveRecordsConfig(live, { warn: quiet });
    ensureLiveRecords(cfg, { warn: quiet });
    copyFileSync(cfg.records, join(ws, 'r.json'));
    const T = 1_700_000_000;
    utimesSync(join(ws, 'r.json'), T, T);
    await serve(ws, async (base) => {
      const a = await (await fetch(`${base}/api/roadmap/map?block=1`)).json();
      appendFileSync(join(live, 'docs', 'ROADMAP.md'), '\n### FEAT-NEW-1 — New\n**Status:** PLANNED\n');
      ensureLiveRecords(cfg, { warn: quiet });
      copyFileSync(cfg.records, join(ws, 'r.next'));
      renameSync(join(ws, 'r.next'), join(ws, 'r.json'));
      utimesSync(join(ws, 'r.json'), T, T);
      assert.equal(statSync(join(ws, 'r.json')).mtimeMs, T * 1000);
      const b = await (await fetch(`${base}/api/roadmap/map?block=1`)).json();
      assert.equal(b.children.length, a.children.length + 1);
    });
  });

  test('the fingerprint names the source: a byte-identical copy elsewhere is rebuilt, not reused', () => {
    const ws = project();
    const cfg = liveRecordsConfig(ws, { warn: quiet });
    assert.equal(ensureLiveRecords(cfg, { warn: quiet }).rebuilt, true);
    assert.equal(ensureLiveRecords(cfg, { warn: quiet }).rebuilt, false);
    writeFileSync(join(ws, 'docs', 'COPY.md'), ROADMAP);
    assert.equal(ensureLiveRecords({ ...cfg, source: join(ws, 'docs', 'COPY.md') }, { warn: quiet }).rebuilt, true);
  });

  test('a side input replaced with a tied mtime changes the fingerprint (size/inode)', () => {
    const ws = project();
    const cfg = liveRecordsConfig(ws, { warn: quiet });
    ensureLiveRecords(cfg, { warn: quiet });
    const p = join(ws, 'smart-memory-ops/status/work-map.md');
    utimesSync(p, 1_700_000_000, 1_700_000_000);
    ensureLiveRecords(cfg, { warn: quiet });
    writeFileSync(p + '.n', WORK_MAP + '| 2 | Core | ACTIVE | x | y | z |\n');
    renameSync(p + '.n', p);
    utimesSync(p, 1_700_000_000, 1_700_000_000);
    assert.equal(ensureLiveRecords(cfg, { warn: quiet }).rebuilt, true);
  });
});

describe('MEDIUM 4, 5, 6', () => {
  test('a table-format roadmap is declined by name, never published as an empty Map', async () => {
    const table = '# Roadmap\n\n## Phase 1\n\n| # | Feature | Description | Status |\n|---|---|---|---|\n| 1 | TBL-ONE-1 | First | COMPLETE |\n| 2 | TBL-TWO-1 | Second | PLANNED |\n';
    const ws = project(undefined, table);
    assert.throws(() => buildLiveRecords(liveRecordsConfig(ws, { warn: quiet }), { warn: quiet }), UnsupportedRoadmapError);
    await serve(ws, async (base) => {
      const r = await fetch(`${base}/api/roadmap/map`);
      assert.equal(r.status, 422);
      assert.match((await r.json()).error, /table-format roadmap/);
    });
    assert.equal(existsSync(join(ws, '.compose', 'data', 'roadmap-records.json')), false);
  });

  test('live source links resolve against the live workspace (the project root), not the default checkout', () => {
    const ws = project();
    assert.equal(resolveRoadmapRecords(ws, { warn: quiet }).workspace, ws);
  });

  test('a dependency on a dotted id is kept and validates', () => {
    const ws = project();
    const doc = buildLiveRecords(liveRecordsConfig(ws, { warn: quiet }), { warn: quiet });
    const one = doc.records.find((r) => r.id === 'FEAT-ONE-1');
    assert.deepEqual(one.depends_on, ['CORE-2.0-DOTTED-1']);
  });
});
