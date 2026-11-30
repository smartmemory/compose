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
import { attachRoadmapMapRoutes, resolveRecordsPath } from '../server/roadmap-map-routes.js';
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
