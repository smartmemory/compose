/**
 * usab-s5-roadmap-entry-read.test.js — COMP-USABILITY-S5-FEATURE-PANEL: GET /api/roadmap/map/entry over a live text roadmap
 * (a temporary workspace the live loader builds records from) and the guards of lib/roadmap-entry-read.js.
 * Mechanism: the entry is located by the record's own line and ends at the next heading of the same or higher level (a
 * list item at its continuation lines); the line and byte caps; an unknown id is "not on the roadmap"; ids with `..` or
 * `/` are refused before any path is built; a symlinked or sealed-looking file is never served; the not-parsed line form
 * takes only lines the server reported; plan file and wave lines.
 */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { attachRoadmapMapRoutes } from '../server/roadmap-map-routes.js';
import {
  ENTRY_LINE_CAP, capLines, checkEntryId, entryAt, entryEnd, EntryReadError, guardedFile, looksSealed,
} from '../lib/roadmap-entry-read.js';

const LONG = Array.from({ length: 150 }, (_, i) => `long line ${i + 1}`).join('\n');
const ROADMAP = `# Roadmap

## Active Development

### FEAT-ONE-1 — First feature
**Status:** PLANNED · **Priority:** P1
Body line.
#### A sub-heading stays inside
Sub body.

### FEAT-LONG-1 — A long entry
**Status:** IN_PROGRESS
${LONG}

### FEAT-GROUP-1 — A group
**Status:** PLANNED
1. **FEAT-LIST-1** \`PLANNED\` · P2 — First list entry.
   continuation of the first entry
2. **FEAT-LIST-2** \`PLANNED\` — Second list entry.

### FEAT-NOSTATUS-1 — No status at all
Just prose.

## Later
`;
const WORK_MAP = `# Work map

| # | Block | State | Next | Waits on | Source |
|---|---|---|---|---|---|
| 1 | Features | ACTIVE | x | y | z |
`;
const RULES = { _not_sure: { ids: [] }, 1: { roadmap: ['FEAT-'] } };
const WAVE = `flows:\n  w:\n    steps:\n      - id: s1\n        do: "BUILD unit=FEAT-ONE-1 brief=x"\n`;
const lineOf = (needle) => ROADMAP.split('\n').findIndex((l) => l.includes(needle)) + 1;

function workspace(dir, { roadmapRel = 'docs/ROADMAP.md' } = {}) {
  for (const d of ['.compose', 'docs/features/FEAT-ONE-1', 'docs/features/FEAT-LIST-1', 'docs/features/FEAT-LIST-2/plan.md', 'smart-memory-ops/status',
    'smart-memory-ops/units/FEAT-ONE-1', 'smart-memory-ops/units/WAVE-X', 'smart-memory-ops/queues', join(roadmapRel, '..')]) {
    mkdirSync(join(dir, d), { recursive: true });
  }
  writeFileSync(join(dir, roadmapRel), ROADMAP);
  writeFileSync(join(dir, 'smart-memory-ops/status/work-map.md'), WORK_MAP);
  writeFileSync(join(dir, 'smart-memory-ops/status/work-map.blocks.json'), JSON.stringify(RULES));
  writeFileSync(join(dir, 'smart-memory-ops/units/FEAT-ONE-1/brief.md'), '# FEAT-ONE-1: build it\nwave: WAVE-X\n');
  writeFileSync(join(dir, 'smart-memory-ops/units/WAVE-X/wave.stratum.yaml'), WAVE);
  writeFileSync(join(dir, 'docs/features/FEAT-ONE-1/plan.md'), '# Plan\nstep one\n');
  writeFileSync(join(dir, 'outside.env'), 'NOT=served\n');
  symlinkSync(join(dir, 'outside.env'), join(dir, 'docs/features/FEAT-LIST-1/plan.md'));
  writeFileSync(join(dir, '.compose', 'compose.json'), JSON.stringify({ paths: { roadmap: roadmapRel, features: 'docs/features' } }));
}

let tmp, server, base, root;
const warnings = [];
before(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'usab-s5-entry-'));
  mkdirSync(join(tmp, 'ws'));
  mkdirSync(join(tmp, 'sealed'));
  workspace(join(tmp, 'ws'));
  workspace(join(tmp, 'sealed'), { roadmapRel: 'secrets/ROADMAP.md' });
  root = join(tmp, 'ws');
  const app = express();
  attachRoadmapMapRoutes(app, { getRoot: () => root, warn: (m) => warnings.push(m) });
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}/api/roadmap/map/entry`;
});
after(() => { server.close(); rmSync(tmp, { recursive: true, force: true }); });
const get = async (q) => { const r = await fetch(`${base}?${q}`); return { status: r.status, body: await r.json() }; };

describe('entry route: a live text roadmap', () => {
  test('known id: the entry from its own line to the next heading of the same level, with plan and wave lines', async () => {
    const { status, body } = await get('id=FEAT-ONE-1');
    assert.equal(status, 200);
    assert.equal(body.source, `docs/ROADMAP.md:${lineOf('### FEAT-ONE-1')}`);
    assert.equal(body.status, 'PLANNED');
    assert.equal(body.block.id, '1');
    const lines = body.entry.text.split('\n');
    assert.equal(lines[0], '### FEAT-ONE-1 — First feature');
    assert.ok(lines.includes('#### A sub-heading stays inside') && lines.includes('Sub body.'), 'a deeper heading stays in the entry');
    assert.ok(!body.entry.text.includes('FEAT-LONG-1'), 'the next h3 ends it');
    assert.equal(body.entry.truncated, false);
    assert.deepEqual(body.plan, { name: 'plan.md', exists: true });
    assert.deepEqual(body.waves, [{ unit: 'FEAT-ONE-1', wave: 'WAVE-X', step: 's1' }]);
  });

  test('part=plan: the plan text, read in place; a feature with no folder says no plan and no wave', async () => {
    const plan = await get('id=FEAT-ONE-1&part=plan');
    assert.equal(plan.status, 200);
    assert.equal(plan.body.plan.text, '# Plan\nstep one\n');
    const none = await get('id=FEAT-NOSTATUS-1');
    assert.equal(none.status, 404, 'a no-status heading is not a feature record');
    const g = await get('id=FEAT-GROUP-1');
    assert.equal(g.status, 200);
    assert.deepEqual(g.body.plan, { name: 'plan.md', exists: false });
    assert.deepEqual(g.body.waves, []);
  });

  test('a list-item entry is the item plus its continuation lines, never the next item', async () => {
    const { status, body } = await get('id=FEAT-LIST-1');
    assert.equal(status, 200);
    assert.deepEqual(body.entry.text.split('\n'), ['1. **FEAT-LIST-1** `PLANNED` · P2 — First list entry.', '   continuation of the first entry']);
  });

  test('cap: a long entry stops at the line cap and says where it continues', async () => {
    const { body } = await get('id=FEAT-LONG-1');
    const start = lineOf('### FEAT-LONG-1');
    assert.equal(body.entry.shown, ENTRY_LINE_CAP);
    assert.equal(body.entry.truncated, true);
    assert.equal(body.entry.continues_from, start + ENTRY_LINE_CAP);
    assert.equal(body.entry.total, 152 + 1, 'heading, status, 150 lines and the blank line before the next heading');
  });

  test('unknown id: 404 "not on the roadmap"', async () => {
    const { status, body } = await get('id=FEAT-GONE-9');
    assert.equal(status, 404);
    assert.equal(body.error, 'not on the roadmap');
    assert.equal(body.not_on_roadmap, true);
  });

  test('ids with .. or / and sealed-looking ids are refused before any path is built', async () => {
    for (const q of ['id=..%2F..%2Fetc', 'id=a..b', 'id=FEAT-ONE-1%2F..', 'id=docs%2FROADMAP.md', 'id=..', 'id=.env']) {
      assert.equal((await get(q)).status, 400, q);
    }
    assert.equal((await get('id=x.env')).status, 403);
    assert.equal((await get('id=FEAT-ONE-1&line=5')).status, 400);
    assert.equal((await get('id=FEAT-ONE-1&part=../x')).status, 400);
  });

  test('a symlinked plan file to a sealed-looking file is never served (line names why, part=plan refuses)', async () => {
    const { status, body } = await get('id=FEAT-LIST-1');
    assert.equal(status, 200);
    assert.equal(body.plan.exists, false);
    assert.match(body.plan.why, /not served/);
    const p = await get('id=FEAT-LIST-1&part=plan');
    assert.equal(p.status, 403);
    assert.ok(!JSON.stringify(p.body).includes('NOT=served'));
    const dir = await get('id=FEAT-LIST-2&part=plan');
    assert.equal(dir.status, 403, 'a directory named plan.md is not a plain file');
  });

  test('a roadmap configured under a sealed-looking path: the entry text is refused', async () => {
    root = join(tmp, 'sealed');
    try {
      const { status, body } = await get('id=FEAT-ONE-1');
      assert.equal(status, 200);
      assert.equal(body.entry, null);
      assert.match(body.entry_missing, /sealed-looking/);
    } finally { root = join(tmp, 'ws'); }
  });

  test('line form: only a line the server reported as not parsed', async () => {
    const n = lineOf('### FEAT-NOSTATUS-1');
    const { status, body } = await get(`line=${n}`);
    assert.equal(status, 200);
    assert.equal(body.not_parsed.reason, 'no-status-line');
    assert.equal(body.entry.text.split('\n')[0], '### FEAT-NOSTATUS-1 — No status at all');
    assert.equal((await get(`line=${lineOf('### FEAT-ONE-1')}`)).status, 404);
    for (const q of ['line=0', 'line=-1', 'line=1e3', 'line=abc']) assert.equal((await get(q)).status, 400, q);
  });
});

describe('entry read: library guards', () => {
  test('entryEnd: heading levels, list items, paragraphs', () => {
    const L = ['## A', 'a', '### B', 'b', '## C', '- x', '  - nested', 'lazy', '- y', 'para', 'more', '', 'after'];
    assert.equal(entryEnd(L, 0), 4, 'h2 runs past the h3 to the next h2');
    assert.equal(entryEnd(L, 2), 4);
    assert.equal(entryEnd(L, 5), 8, 'an item keeps nested and lazy lines, stops at the next item');
    assert.equal(entryEnd(L, 9), 11, 'a paragraph stops at the blank line');
  });

  test('capLines: byte cap', () => {
    const c = capLines(['aaaa', 'bbbb', 'cccc'], 0, 3, { lineCap: 10, byteCap: 10 });
    assert.deepEqual([c.text, c.shown, c.truncated, c.continues_from], ['aaaa\nbbbb', 2, true, 3]);
  });

  test('entryAt: a line that no longer names the id is a 409, never neighbouring text', () => {
    assert.throws(() => entryAt(['### OTHER-1 — x'], 1, { mustName: 'FEAT-ONE-1' }), (e) => e instanceof EntryReadError && e.status === 409);
    assert.throws(() => entryAt(['x'], 5), (e) => e.status === 409);
    assert.throws(() => entryAt(['### FEAT-ONE-10 — x'], 1, { mustName: 'FEAT-ONE-1' }), (e) => e.status === 409, 'a longer id is not a match');
  });

  test('looksSealed and checkEntryId', () => {
    for (const p of ['/h/.keys', '/x/smart-memory-infra/secrets/a', '/h/.config/sm-deliver/t', '/srv/wiki/sealed/t', 'a/.env', 'a/prod.env']) assert.equal(looksSealed(p), true, p);
    for (const p of ['/x/docs/ROADMAP.md', '/x/ADMIN-SECRETS-VIEW-1/plan.md', '/x/environment.md']) assert.equal(looksSealed(p), false, p);
    assert.equal(checkEntryId('CORE-2.0-DOTTED-1').ok, true);
    assert.equal(checkEntryId('a..b').ok, false);
    assert.equal(checkEntryId('a/b').ok, false);
  });

  test('guardedFile: a symlink or a file resolving outside its folder is refused', () => {
    const d = mkdtempSync(join(tmpdir(), 'usab-s5-guard-'));
    try {
      mkdirSync(join(d, 'in'));
      writeFileSync(join(d, 'out.md'), 'x');
      writeFileSync(join(d, 'in', 'ok.md'), 'x');
      symlinkSync(join(d, 'out.md'), join(d, 'in', 'link.md'));
      assert.ok(guardedFile(join(d, 'in', 'ok.md'), join(d, 'in')).endsWith('ok.md'));
      assert.throws(() => guardedFile(join(d, 'in', 'link.md'), join(d, 'in')), (e) => e.status === 403);
      assert.throws(() => guardedFile(join(d, 'out.md'), join(d, 'in')), (e) => e.status === 403);
      assert.throws(() => guardedFile(join(d, 'in', 'none.md'), join(d, 'in')), (e) => e.status === 404);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});
