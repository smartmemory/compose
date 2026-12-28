/**
 * roadmap-map-routes.test.js — COMP-ROADMAP-SCREEN-TWO-WAYS-1: GET /api/roadmap/map and /ideas over the test roadmap.
 * Mechanism: paging (offset/limit/next_offset), each sort, each level's shape, the not-sure marker from the overlay,
 * the idea count present only on blocks the cluster table has a row for, and the records-path setting.
 */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { attachRoadmapMapRoutes, resolveRecordsPath, roadmapUnitLinks, NO_TEXT_ROADMAP } from '../server/roadmap-map-routes.js';
import { TEST_RECORDS_FILE } from '../lib/roadmap-map.js';

const NODE_KEYS = ['id', 'level', 'title', 'status', 'parent', 'children', 'by_status', 'open_tasks', 'oldest_open', 'flags', 'drift', 'open', 'last_changed'];
const fixture = JSON.parse(readFileSync(TEST_RECORDS_FILE, 'utf8'));
const clusters = JSON.parse(readFileSync(join(TEST_RECORDS_FILE, '..', 'idea-clusters.json'), 'utf8')).clusters;

let server, base;
const warnings = [];
before(async () => {
  const app = express();
  attachRoadmapMapRoutes(app, { getRoot: () => null, warn: (m) => warnings.push(m) });
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const get = async (q) => { const r = await fetch(`${base}${q}`); return { status: r.status, body: await r.json() }; };

describe('roadmap map route: levels', () => {
  test('block level: every block, same node keys, idea count only where the cluster table has a row', async () => {
    const { status, body } = await get('/api/roadmap/map');
    assert.equal(status, 200);
    assert.equal(body.level, 'block');
    assert.equal(body.node, null);
    const blocks = fixture.records.filter((r) => r.level === 'block').map((r) => r.id);
    assert.deepEqual(body.children.map((n) => n.id), blocks);
    for (const n of body.children) for (const k of NODE_KEYS) assert.ok(k in n, `${n.id} lacks ${k}`);
    const want = new Map();
    for (const c of clusters) want.set(c.block, (want.get(c.block) ?? 0) + c.ideas);
    const rows = body.children.map((n) => ({ id: n.id, ideas: n.ideas?.count ?? null }));
    assert.deepEqual(rows, blocks.map((id) => ({ id, ideas: want.get(id) ?? null })));
    assert.ok(rows.some((r) => r.ideas == null) && rows.some((r) => r.ideas != null), 'both cases are exercised');
    for (const n of body.children) if (!want.has(n.id)) assert.equal('ideas' in n, false, `${n.id} has no row, so no field`);
  });

  test('feature level: the block node plus its features with not_sure from the overlay', async () => {
    const assignment = JSON.parse(readFileSync(join(TEST_RECORDS_FILE, '..', 'block-assignment.json'), 'utf8'));
    const [nsId, nsVal] = Object.entries(assignment.blocks).find(([, v]) => v.not_sure);
    const { body } = await get(`/api/roadmap/map?block=${nsVal.block}&limit=200`);
    assert.equal(body.level, 'feature');
    assert.equal(body.node.id, nsVal.block);
    let found = null;
    for (let off = 0; off != null && !found; ) {
      const page = (await get(`/api/roadmap/map?block=${nsVal.block}&limit=200&offset=${off}`)).body;
      found = page.children.find((n) => n.id === nsId);
      off = page.next_offset;
    }
    assert.equal(found.not_sure, String(nsVal.not_sure));
    assert.ok(body.children.every((n) => n.level === 'feature' && 'not_sure' in n && 'placed_by' in n));
    assert.ok(body.children.some((n) => n.not_sure === null));
  });

  test('task level: the feature node plus its tasks', async () => {
    const task = fixture.records.find((r) => r.level === 'task');
    const { body } = await get(`/api/roadmap/map?feature=${encodeURIComponent(task.parent)}`);
    assert.equal(body.level, 'task');
    assert.equal(body.node.id, task.parent);
    assert.ok(body.children.some((n) => n.id === task.id));
    for (const n of body.children) { assert.equal(n.level, 'task'); assert.ok('verdict' in n && 'stamps' in n); }
  });
});

describe('roadmap map route: paging and sort', () => {
  const BIG = '2';
  test('pages of the largest block join to the whole list, in file order, with next_offset ending at null', async () => {
    const want = fixture.records.filter((r) => r.level === 'feature' && r.parent === BIG).map((r) => r.id);
    assert.ok(want.length > 200, 'largest block is bigger than one page');
    const got = [];
    let off = 0, pages = 0;
    while (off != null) {
      const { body } = await get(`/api/roadmap/map?block=${BIG}&limit=100&offset=${off}`);
      assert.equal(body.total, want.length);
      assert.ok(body.children.length <= 100);
      got.push(...body.children.map((n) => n.id));
      off = body.next_offset; pages++;
    }
    assert.deepEqual(got, want);
    assert.equal(pages, Math.ceil(want.length / 100));
  });

  test('limit is capped at 200 and defaults to 50', async () => {
    assert.equal((await get(`/api/roadmap/map?block=${BIG}&limit=9999`)).body.children.length, 200);
    assert.equal((await get(`/api/roadmap/map?block=${BIG}`)).body.children.length, 50);
  });

  test('each sort orders the whole level, then pages', async () => {
    const all = async (sort) => (await get(`/api/roadmap/map?block=${BIG}&limit=200&sort=${sort}`)).body.children
      .concat((await get(`/api/roadmap/map?block=${BIG}&limit=200&offset=200&sort=${sort}`)).body.children);
    const drift = await all('drift');
    for (let i = 1; i < drift.length; i++) assert.ok(drift[i - 1].drift >= drift[i].drift, 'drift first');
    assert.ok(drift[0].drift > 0);
    const changed = await all('changed');
    for (let i = 1; i < changed.length; i++) assert.ok((changed[i - 1].last_changed ?? '') >= (changed[i].last_changed ?? ''), 'newest first');
    const status = await all('status');
    const rank = ['BLOCKED', 'IN_PROGRESS', 'PARTIAL', 'PLANNED', 'PARKED', 'COMPLETE', 'SUPERSEDED', 'KILLED'];
    for (let i = 1; i < status.length; i++) assert.ok(rank.indexOf(status[i - 1].status) <= rank.indexOf(status[i].status), 'status order');
    assert.equal(new Set(status.map((n) => n.id)).size, status.length);
  });

  test('bad input is a 400, never a silent default', async () => {
    assert.equal((await get('/api/roadmap/map?sort=nope')).status, 400);
    assert.equal((await get('/api/roadmap/map?offset=-1')).status, 400);
    assert.equal((await get('/api/roadmap/map?block=NOPE')).status, 400);
    assert.equal((await get('/api/roadmap/map?block=a%20b')).status, 400);
  });
});

describe('roadmap map route: ideas and setting', () => {
  test('/ideas lists one row per cluster for a block with rows, 404 for a block without', async () => {
    const withRow = clusters[0].block;
    const { status, body } = await get(`/api/roadmap/map/ideas?block=${withRow}`);
    assert.equal(status, 200);
    const mine = clusters.filter((c) => c.block === withRow);
    assert.equal(body.clusters.length, mine.length);
    assert.equal(body.count, mine.reduce((n, c) => n + c.ideas, 0));
    assert.equal((await get('/api/roadmap/map/ideas?block=U')).status, 404);
  });

  test('roadmap.records in .compose/compose.json picks the records file; no setting = the test roadmap', () => {
    const dir = mkdtempSync(join(tmpdir(), 'roadmap-map-'));
    try {
      assert.equal(resolveRecordsPath(dir), TEST_RECORDS_FILE);
      mkdirSync(join(dir, '.compose'));
      writeFileSync(join(dir, '.compose', 'compose.json'), JSON.stringify({ roadmap: { records: 'x/roadmap.json' } }));
      assert.equal(resolveRecordsPath(dir), join(dir, 'x/roadmap.json'));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('remote mode mounts nothing', () => {
    const calls = [];
    assert.equal(attachRoadmapMapRoutes({ get: (p) => calls.push(p) }, { remote: true }), false);
    assert.equal(calls.length, 0);
  });
});

describe('roadmap map route: filter, search, source (COMP-ROADMAP-SCREEN-MAP-FINISH-1)', () => {
  const featuresOf2 = fixture.records.filter((r) => r.level === 'feature' && r.parent === '2');
  const pageAll = async (qs) => {
    const ids = []; let total = null;
    for (let off = 0; off != null; ) {
      const { body } = await get(`/api/roadmap/map?${qs}&limit=50&offset=${off}`);
      total = body.total; ids.push(...body.children.map((n) => n.id)); off = body.next_offset;
    }
    return { ids, total };
  };

  test('search runs over the whole level: total is the match count, pages join back to the matches', async () => {
    const word = 'view';
    const want = featuresOf2.filter((f) => `${f.id} ${f.title}`.toLowerCase().includes(word)).map((f) => f.id);
    assert.ok(want.length > 50, `fixture must give more than one page (${want.length})`);
    const { ids, total } = await pageAll(`block=2&q=${word}`);
    assert.equal(total, want.length);
    assert.deepEqual(ids, want); // file order kept, no gap, no repeat across pages
    assert.ok(want.length < featuresOf2.length, 'the search actually removed rows');
  });

  test('search by id fragment, case-insensitive, and an unmatched search is an empty page, not an error', async () => {
    const id = featuresOf2[8].id;
    const { body } = await get(`/api/roadmap/map?block=2&q=${id.slice(4, 20).toLowerCase()}`);
    assert.ok(body.children.some((n) => n.id === id));
    const none = (await get('/api/roadmap/map?block=2&q=zzzz-no-such-thing')).body;
    assert.equal(none.total, 0); assert.deepEqual(none.children, []); assert.equal(none.next_offset, null);
  });

  test('flag filter plus search plus sort: paging still holds and the total counts the filtered rows', async () => {
    const flag = 'open-with-no-task';
    const flagged = (await pageAll(`block=2&flag=${flag}`));
    assert.ok(flagged.total > 0);
    const { body: first } = await get(`/api/roadmap/map?block=2&flag=${flag}&limit=3`);
    assert.equal(first.children.length, Math.min(3, flagged.total));
    assert.ok(first.children.every((n) => flag in n.flags));
    const sorted = await pageAll(`block=2&flag=${flag}&sort=status&q=a`);
    const plain = await pageAll(`block=2&flag=${flag}&q=a`);
    assert.equal(sorted.total, plain.total);
    assert.deepEqual([...sorted.ids].sort(), [...plain.ids].sort());
  });

  test('bad input is 400: unknown flag, over-long or repeated q', async () => {
    assert.equal((await get('/api/roadmap/map?flag=nope')).status, 400);
    assert.equal((await get(`/api/roadmap/map?q=${'x'.repeat(201)}`)).status, 400);
    assert.equal((await get('/api/roadmap/map?q=a&q=b')).status, 400);
    assert.equal((await get('/api/roadmap/map?flag=')).status, 200); // empty = all
  });

  test('a feature carries its source file and line; a task its unit folder ids; source_path only when the file exists here', async () => {
    const f = fixture.records.find((r) => r.level === 'feature' && r.id === 'BUG-CANVAS-PARROT-1');
    const { body } = await get(`/api/roadmap/map?block=${f.parent}&q=${f.id}`);
    const n = body.children.find((c) => c.id === f.id);
    assert.deepEqual(n.source, f.source);
    assert.ok('source_path' in n);
    if (n.source_path) assert.match(n.source_path, /^~\/.*smart-memory-docs\/docs\/ROADMAP\.md$/);
    const t = (await get(`/api/roadmap/map?feature=${f.id}`)).body.children[0];
    assert.deepEqual(t.units, fixture.records.find((r) => r.id === t.id && r.level === 'task').units);
    assert.equal(t.source.line, null);
    assert.match(t.source.file, /units\/BUG-CANVAS-PARROT-1$/);
  });
});

describe('roadmap map route: unit -> record lookup (COMP-PLAN-LOOK-1 fix r1)', () => {
  test('a unit named by a feature id, and one named only in a task units[] list, both resolve with their feature', async () => {
    const { status, body } = await get('/api/roadmap/map/units');
    assert.equal(status, 200);
    assert.equal(body.records_file, TEST_RECORDS_FILE);
    assert.equal(body.count, Object.keys(body.units).length);
    const f = body.units['IMPORT-RABBIT-TURTLE-1'];
    assert.equal(f.level, 'feature');
    assert.equal(f.feature, 'IMPORT-RABBIT-TURTLE-1');
    assert.equal(f.source, 'smart-memory-docs/docs/ROADMAP.md:498');
    const t = body.units['BUG-RIVER-JACKET-1-FIX-R1'];
    assert.equal(t.level, 'task');
    assert.equal(t.via, 'task units');
    assert.equal(t.id, 'BUG-RIVER-JACKET-1');
    assert.equal(t.feature, 'BUG-RIVER-JACKET-1');
    assert.equal(body.units['NO-SUCH-UNIT-1'], undefined);
  });

  test('fix r2: the body maps record ids too (for a stamp row\'s declared roadmap_id); a task id resolves to its own record', async () => {
    const { body } = await get('/api/roadmap/map/units');
    assert.equal(body.records['IMPORT-RABBIT-TURTLE-1'].level, 'feature');
    const t = body.records['BUG-RIVER-JACKET-1'];
    assert.ok(t, 'a record id is in records');
    const [block, title] = Object.entries(body.blocks)[0]; // F-14: Day names a block by its title
    assert.ok(title && title !== block, 'the titles of the blocks are in the answer');
    assert.equal(body.records['BUG-RIVER-JACKET-1-FIX-R1'], undefined, 'a unit listed in units[] is not a record id');
  });
});

describe('roadmapUnitLinks ambiguity (COMP-PLAN-LOOK-1 fix r2)', () => {
  const src = (features, tasks) => ({
    workspaceRoot: null,
    map: { features, featureById: new Map(features.map((f) => [f.id, f])), tasksOf: new Map([['all', tasks]]) },
  });
  test('an id named under two features is ambiguous with every record listed; one feature named twice is not', () => {
    const F = [{ id: 'F-A', level: 'feature', parent: '1' }, { id: 'F-B', level: 'feature', parent: '2' }];
    const T = [
      { id: 'T-1', level: 'task', parent: 'F-A', units: ['U-SHARED', 'U-ONE'] },
      { id: 'T-2', level: 'task', parent: 'F-B', units: ['U-SHARED'] },
      { id: 'T-3', level: 'task', parent: 'F-A', units: ['U-ONE'] },
    ];
    const { units, records } = roadmapUnitLinks(src(F, T));
    assert.deepEqual(units['U-SHARED'].ambiguous.map((r) => `${r.id}:${r.feature}`), ['T-1:F-A', 'T-2:F-B']);
    assert.equal(units['U-ONE'].ambiguous, undefined);
    assert.equal(units['U-ONE'].id, 'T-1');
    assert.equal(records['T-2'].feature, 'F-B');
    assert.equal(records['U-SHARED'], undefined);
  });
  test('a feature id that is also listed in another feature\'s task is ambiguous; listed in its own task it is not', () => {
    const F = [{ id: 'F-A', level: 'feature' }, { id: 'F-B', level: 'feature' }];
    const T = [{ id: 'T-1', level: 'task', parent: 'F-B', units: ['F-A', 'F-B'] }];
    const { units } = roadmapUnitLinks(src(F, T));
    assert.equal(units['F-A'].ambiguous.length, 2);
    assert.equal(units['F-B'].ambiguous, undefined);
    assert.equal(units['F-B'].level, 'feature');
  });
});

describe('roadmap map route: source_path follows the workspace setting (COMP-ROADMAP-SCREEN-MAP-FINISH-1)', () => {
  const FID = 'BUG-CANVAS-PARROT-1';
  const f = fixture.records.find((r) => r.id === FID && r.level === 'feature');
  const readPath = async (root) => {
    const app = express();
    attachRoadmapMapRoutes(app, { getRoot: () => root, warn: () => {} });
    const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    try {
      const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/roadmap/map?block=${f.parent}&q=${FID}`);
      return (await res.json()).children.find((c) => c.id === FID).source_path;
    } finally { srv.close(); }
  };

  test('the file exists under the configured workspace: a ~ path; absent: null; no setting and no default folder is not asserted', async () => {
    const root = mkdtempSync(join(process.cwd(), '.tmp-roadmap-route-'));
    try {
      mkdirSync(join(root, '.compose'), { recursive: true });
      mkdirSync(join(root, 'ws'), { recursive: true });
      writeFileSync(join(root, '.compose', 'compose.json'), JSON.stringify({ roadmap: { workspace: 'ws' } }));
      assert.equal(await readPath(root), null, 'file absent: no link');
      mkdirSync(join(root, 'ws', 'smart-memory-docs', 'docs'), { recursive: true });
      writeFileSync(join(root, 'ws', f.source.file), '# roadmap\n');
      const p = await readPath(root);
      assert.match(p, /^~\//);
      assert.ok(p.endsWith(`/ws/${f.source.file}`));
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe('roadmap find route: the whole tree (COMP-USABILITY-S3-FIND-FROM-TOP)', () => {
  const recs = fixture.records;
  const blockOf = new Map(recs.filter((r) => r.level === 'feature').map((f) => [f.id, f.parent]));
  const task = recs.find((r) => r.level === 'task');
  const find = (qs) => get(`/api/roadmap/map/find?${qs}`);

  test('finds every level, each match with its path (block > feature), ranked id first', async () => {
    const { status, body } = await find(`q=${encodeURIComponent(task.id)}&limit=100`);
    assert.equal(status, 200);
    const levels = new Set(body.matches.map((m) => m.level));
    assert.ok(levels.has('task') && levels.has('feature'), `task and feature both found: ${[...levels]}`);
    const t = body.matches.find((m) => m.level === 'task' && m.id === task.id);
    assert.deepEqual(t.path.map((p) => [p.level, p.id]), [['block', blockOf.get(task.parent)], ['feature', task.parent]]);
    const f = body.matches.find((m) => m.level === 'feature');
    assert.deepEqual(f.path.map((p) => p.level), ['block']);
    assert.equal(body.matches[0].rank, 'exact');
    const ranks = body.matches.map((m) => ({ exact: 0, prefix: 1, id: 2, title: 3 })[m.rank]);
    assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), 'best rank first');
  });

  test('a block is found with an empty path; title words match in any order, case-insensitive', async () => {
    const b = recs.find((r) => r.level === 'block' && r.id === '2');
    const { body } = await find(`q=${encodeURIComponent(b.title.split(' ').slice(-2).reverse().join(' ').toUpperCase())}`);
    const m = body.matches.find((x) => x.level === 'block' && x.id === '2');
    assert.ok(m, 'block 2 found by its title words');
    assert.deepEqual(m.path, []);
  });

  test('the cap: total counts every match, `more` the ones left out, limit is held at 100', async () => {
    const want = recs.filter((r) => `${r.id} ${r.title} ${(r.units ?? []).join(' ')}`.toLowerCase().includes('bug')).length;
    assert.ok(want > 100, `fixture gives more than the max cap (${want})`);
    const small = (await find('q=bug&limit=5')).body;
    assert.equal(small.total, want);
    assert.equal(small.matches.length, 5);
    assert.equal(small.more, want - 5);
    const big = (await find('q=bug&limit=5000')).body;
    assert.equal(big.limit, 100);
    assert.equal(big.matches.length, 100);
    assert.equal((await find('q=bug')).body.matches.length, 20, 'default cap');
  });

  test('an empty or blank query finds nothing and is not an error; no match is an empty list', async () => {
    for (const qs of ['', 'q=', 'q=%20%20']) {
      const { status, body } = await find(qs);
      assert.equal(status, 200);
      assert.deepEqual([body.total, body.matches], [0, []]);
    }
    const none = (await find('q=zzzz-no-such-thing')).body;
    assert.deepEqual([none.total, none.more, none.matches], [0, 0, []]);
  });

  test('a query over 200 characters, a repeated q and a bad limit are refused with 400', async () => {
    assert.equal((await find(`q=${'a'.repeat(201)}`)).status, 400);
    assert.equal((await find(`q=${'a'.repeat(200)}`)).status, 200);
    assert.equal((await find('q=a&q=b')).status, 400);
    assert.equal((await find('q=a&limit=-1')).status, 400);
    assert.equal((await find('q=a&limit=x')).status, 400);
  });
});

// COMP-USABILITY-S5-FEATURE-PANEL: the entry route on a project with no text roadmap (records file only) gives a named
// answer, never a 500 or a blank; the full route and guard tests are in test/usab-s5-roadmap-entry-read.test.js.
describe('roadmap map route: entry on a records-only project', () => {
  test('a known feature: its record, entry null with the named reason; unknown id 404; bad input 400', async () => {
    const f = fixture.records.find((r) => r.level === 'feature');
    const { status, body } = await get(`/api/roadmap/map/entry?id=${encodeURIComponent(f.id)}`);
    assert.equal(status, 200);
    assert.equal(body.id, f.id);
    assert.equal(body.entry, null);
    assert.equal(body.entry_missing, NO_TEXT_ROADMAP);
    assert.ok(Array.isArray(body.flags) && Array.isArray(body.waves));
    assert.equal((await get('/api/roadmap/map/entry?id=NOT-A-FEATURE-9')).body.error, 'not on the roadmap');
    assert.equal((await get('/api/roadmap/map/entry')).status, 400);
    assert.equal((await get('/api/roadmap/map/entry?id=a..b')).status, 400);
  });
});
