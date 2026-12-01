/**
 * roadmap-live-records.test.js — COMP-ROADMAP-RECORDS-LOADER-1: the live loader over a small workspace written here.
 * Mechanism asserted: every entry form becomes a feature record, unreadable entries are listed with line and reason (never
 * dropped), blocks come from the work-map table and features are placed by the block rules, the records file is
 * rebuilt only when an input changes or it is too old, a roadmap edit shows on the next read, and the route serves the
 * live file with its not-parsed list. The workspace is a temp folder (not a git checkout: line dates fall back to mtime).
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, appendFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { liveRecordsConfig, ensureLiveRecords, buildLiveRecords } from '../lib/roadmap-live-records.js';
import { attachRoadmapMapRoutes, resolveRecordsPath, resolveRoadmapRecords, NoRoadmapError } from '../server/roadmap-map-routes.js';
import { loadRoadmapRecords } from '../lib/roadmap-records.js';

const ROADMAP = `# Roadmap

## Active Development

### FEAT-ONE-1 — First feature
**Status:** PLANNED · **Priority:** P1

### FEAT-TWO-1 — Second, status on the heading \`IN_PROGRESS\`

### CORE-2.0-DOTTED-1 — A dotted id
**Status (initiative):** ~~PLANNED~~ → **COMPLETE** (2026-12-01)

### FEAT-ONE-1 — A second copy
**Status:** COMPLETE

### FEAT-ODD-1a — Lowercase suffix
**Status:** PLANNED

### FEAT-EXT-1 — External pointer
**Status:** EXTERNAL

### FEAT-NOSTATUS-1 — No status at all
Just prose.

### FEAT-GROUP-1 — A group of list entries
1. **FEAT-LIST-1** \`PLANNED\` · P2 · new — First list entry.
3c. ~~**FEAT-LIST-2**~~ \`COMPLETE\` — Struck list entry.
0⭐⭐. **OTHER-LIST-3** \`PARKED\` — Starred list entry.
- **FEAT-ONE-1** \`PLANNED\` — a pointer to the section entry.
- **FEAT-LIST-1** \`PLANNED\` — a second list copy.
- **FEAT-MENTION-1** is only mentioned here.
`;

const WORK_MAP = `# Work map

| # | Block | State | Next | Waits on | Source |
|---|---|---|---|---|---|
| 1 | Features | ACTIVE | x | y | z |
| 2 | Core | HELD by owner | x | y | z |
| P | Parked | PARKED | x | y | z |
`;
const RULES = { _not_sure: { ids: [] }, 1: { roadmap: ['FEAT-'] }, 2: { roadmap: ['CORE-'], roadmap_ids: ['FEAT-LIST-2'] } };

let ws;
const roadmapPath = () => join(ws, 'docs', 'ROADMAP.md');
before(() => {
  ws = mkdtempSync(join(tmpdir(), 'roadmap-live-'));
  mkdirSync(join(ws, 'docs'));
  mkdirSync(join(ws, '.compose'));
  mkdirSync(join(ws, 'smart-memory-ops', 'status'), { recursive: true });
  mkdirSync(join(ws, 'smart-memory-ops', 'units', 'FEAT-ONE-1'), { recursive: true });
  mkdirSync(join(ws, 'smart-memory-ops', 'units', 'FEAT-ONE-1-LAND'), { recursive: true });
  mkdirSync(join(ws, 'smart-memory-ops', 'queues'), { recursive: true });
  writeFileSync(join(ws, 'smart-memory-ops', 'units', 'FEAT-ONE-1', 'brief.md'), '# FEAT-ONE-1: build it\n');
  writeFileSync(join(ws, 'smart-memory-ops', 'units', 'FEAT-ONE-1-LAND', 'report.md'), 'done\nVERDICT: LANDED x\n');
  writeFileSync(join(ws, 'smart-memory-ops', 'queues', 'a-units.json'), JSON.stringify({ units: { 'FEAT-ONE-1': { filed_at: '2026-12-01T00:00:00Z' } } }));
  writeFileSync(join(ws, 'smart-memory-ops', 'status', 'work-map.md'), WORK_MAP);
  writeFileSync(join(ws, 'smart-memory-ops', 'status', 'work-map.blocks.json'), JSON.stringify(RULES));
  writeFileSync(roadmapPath(), ROADMAP);
  writeFileSync(join(ws, '.compose', 'compose.json'), JSON.stringify({ paths: { roadmap: 'docs/ROADMAP.md' } }));
});
after(() => rmSync(ws, { recursive: true, force: true }));

const quiet = () => {};
const features = (doc) => doc.records.filter((r) => r.level === 'feature');

describe('live roadmap records', () => {
  test('settings: paths.roadmap turns the loader on; records default under .compose/data; no paths.roadmap = off', () => {
    const cfg = liveRecordsConfig(ws, { warn: quiet });
    assert.equal(cfg.source, roadmapPath());
    assert.equal(cfg.records, join(ws, '.compose', 'data', 'roadmap-records.json'));
    const other = mkdtempSync(join(tmpdir(), 'roadmap-off-'));
    try {
      mkdirSync(join(other, '.compose'));
      writeFileSync(join(other, '.compose', 'compose.json'), JSON.stringify({ paths: { docs: 'docs' } }));
      assert.equal(liveRecordsConfig(other, { warn: quiet }), null);
      assert.throws(() => resolveRecordsPath(other, { warn: quiet, testFallback: false }), NoRoadmapError);
    } finally { rmSync(other, { recursive: true, force: true }); }
  });

  test('every entry form is a feature; unreadable entries are listed with line and reason', () => {
    const doc = buildLiveRecords(liveRecordsConfig(ws, { warn: quiet }), { warn: quiet });
    const ids = features(doc).map((f) => f.id).sort();
    assert.deepEqual(ids, ['CORE-2.0-DOTTED-1', 'FEAT-LIST-1', 'FEAT-LIST-2', 'FEAT-ONE-1', 'FEAT-TWO-1', 'OTHER-LIST-3']);
    const byId = Object.fromEntries(features(doc).map((f) => [f.id, f]));
    assert.equal(byId['FEAT-ONE-1'].status, 'PLANNED'); // the first copy is kept
    assert.equal(byId['FEAT-TWO-1'].status, 'IN_PROGRESS');
    assert.equal(byId['FEAT-TWO-1'].title, 'Second, status on the heading');
    assert.equal(byId['CORE-2.0-DOTTED-1'].status, 'COMPLETE'); // struck word skipped
    assert.equal(byId['FEAT-LIST-2'].status, 'COMPLETE');
    assert.equal(byId['FEAT-LIST-1'].priority, 'P2');
    const np = doc.not_parsed.map((r) => `${r.id}:${r.reason}`).sort();
    assert.deepEqual(np, ['FEAT-EXT-1:unknown-status', 'FEAT-LIST-1:duplicate-id', 'FEAT-NOSTATUS-1:no-status-line', 'FEAT-ONE-1:duplicate-id', 'null:heading-not-id']);
    for (const r of doc.not_parsed) assert.ok(Number.isInteger(r.line) && r.line > 0);
    assert.equal(doc.counts.not_parsed, 5);
    assert.equal(doc.hand_fixes.length, 1); // FEAT-GROUP-1 is a group heading, not a feature
  });

  test('blocks are the work-map rows (all of them) plus U; features placed by ids, longest prefix, else U', () => {
    const doc = buildLiveRecords(liveRecordsConfig(ws, { warn: quiet }), { warn: quiet });
    const blocks = doc.records.filter((r) => r.level === 'block');
    assert.deepEqual(blocks.map((b) => b.id), ['1', '2', 'P', 'U']);
    assert.deepEqual(blocks.map((b) => b.status), ['IN_PROGRESS', 'PARKED', 'PARKED', 'PLANNED']);
    const parent = Object.fromEntries(features(doc).map((f) => [f.id, [f.parent, f.placed_by]]));
    assert.deepEqual(parent['FEAT-LIST-2'], ['2', 'assigned']);
    assert.deepEqual(parent['FEAT-ONE-1'], ['1', 'prefix']);
    assert.deepEqual(parent['CORE-2.0-DOTTED-1'], ['2', 'prefix']);
    assert.deepEqual(parent['OTHER-LIST-3'], ['U', 'unplaced']);
    const task = doc.records.find((r) => r.level === 'task');
    assert.deepEqual([task.id, task.parent, task.units, task.verdict, task.status, task.stamps.filed], ['FEAT-ONE-1', 'FEAT-ONE-1', ['FEAT-ONE-1', 'FEAT-ONE-1-LAND'], 'LANDED', 'COMPLETE', '2026-12-01']);
  });

  test('cache: no rebuild while inputs are unchanged and the file is young; a roadmap edit shows on the next read', () => {
    const cfg = liveRecordsConfig(ws, { warn: quiet });
    const first = ensureLiveRecords(cfg, { warn: quiet });
    assert.equal(first.rebuilt, true);
    assert.equal(loadRoadmapRecords(first.path).records.filter((r) => r.level === 'feature').length, 6); // validated on read
    assert.equal(ensureLiveRecords(cfg, { warn: quiet }).rebuilt, false);
    assert.equal(ensureLiveRecords(cfg, { warn: quiet, now: Date.now() + 10 * 60_000 }).rebuilt, true, 'older than maxAge');
    appendFileSync(roadmapPath(), '\n### FEAT-NEW-1 — Added today\n**Status:** PLANNED\n');
    const after = ensureLiveRecords(cfg, { warn: quiet });
    assert.equal(after.rebuilt, true);
    const recs = JSON.parse(readFileSync(after.path, 'utf8'));
    assert.equal(features(recs).length, 7);
    assert.ok(features(recs).some((f) => f.id === 'FEAT-NEW-1' && f.parent === '1'));
  });

  test('route: the live records file is served, with not_parsed on the block level', async () => {
    const app = express();
    attachRoadmapMapRoutes(app, { getRoot: () => ws, warn: quiet });
    const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      const body = await (await fetch(`${base}/api/roadmap/map`)).json();
      assert.equal(body.records_file, join(ws, '.compose', 'data', 'roadmap-records.json'));
      assert.deepEqual(body.children.map((c) => c.id), ['1', '2', 'P', 'U']);
      assert.equal(body.not_parsed.count, 5);
      assert.equal(body.not_parsed.by_reason['duplicate-id'], 2);
      const feat = await (await fetch(`${base}/api/roadmap/map?block=1`)).json();
      assert.equal(feat.not_parsed, undefined);
      const units = await (await fetch(`${base}/api/roadmap/map/units`)).json();
      assert.equal(units.units['FEAT-ONE-1-LAND'].feature, 'FEAT-ONE-1');
      assert.equal(resolveRoadmapRecords(ws, { warn: quiet }).live, true);
      assert.ok(statSync(body.records_file).size > 0);
    } finally { server.close(); }
  });
});
