/**
 * graph-layout-version.test.js — saved card positions name the project and the map version they were made for (B-GL1),
 * and the merged project map carries one revision over its sources (B-PG).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { attachGraphLayoutRoutes } from '../server/graph-layout-routes.js';
import { buildProjectGraph } from '../server/project-graph.js';
import { withProjectContext } from '../server/project-root.js';
import { graphVersion } from '../lib/graph-version.js';
import { deriveId } from '../lib/discover-workspaces.js';

const MAP = {
  items: [{ id: 'a', title: 'A', status: 'planned', group: 'G' }, { id: 'b', title: 'B', status: 'planned' }],
  connections: [{ id: 'l1', fromId: 'a', toId: 'b', type: 'blocks' }, { id: 'l2', fromId: 'b', toId: 'a', type: 'informs' }],
};
const POS = { a: { x: 1, y: 2 } };

async function layout(t, saved) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'layout-version-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dataDir = join(root, '.compose', 'data'), file = join(dataDir, 'graph-layout.json');
  mkdirSync(dataDir, { recursive: true });
  if (saved) writeFileSync(file, JSON.stringify(saved));
  const state = { map: structuredClone(MAP) };
  const start = async () => {
    const app = express();
    app.use(express.json());
    app.use((_q, _s, next) => withProjectContext({ targetRoot: root, dataDir, config: {} }, next));
    attachGraphLayoutRoutes(app, { getGraph: () => state.map });
    const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
    t.after(() => server.close());
    return async (body) => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/graph/layout`, body
        ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
      return { status: res.status, body: await res.json() };
    };
  };
  return { file, state, start, call: await start(), project: deriveId({ root }).id };
}

test('a map version follows the points, groups and links, not their order, texts or states', () => {
  const v = graphVersion(MAP);
  assert.match(v, /^[0-9a-f]{14}$/);
  assert.equal(graphVersion({ items: [...MAP.items].reverse(), connections: [...MAP.connections].reverse() }), v);
  assert.equal(graphVersion({ ...MAP, items: MAP.items.map((i) => ({ ...i, title: 'x', status: 'complete' })) }), v);
  assert.notEqual(graphVersion({ ...MAP, items: [...MAP.items, { id: 'c' }] }), v);
  assert.notEqual(graphVersion({ ...MAP, items: MAP.items.map((i) => ({ ...i, group: 'H' })) }), v);
  assert.notEqual(graphVersion({ ...MAP, connections: MAP.connections.slice(1) }), v);
});

test('the answer names the project and version, and what the positions were made for survives a restart', async (t) => {
  const { state, start, call, project } = await layout(t);
  const version = graphVersion(MAP);
  assert.deepEqual((await call()).body, { positions: {}, project, version, madeFor: null });
  const saved = await call({ positions: POS, project, version });
  assert.deepEqual(saved.body.madeFor, { project, version });
  state.map.items.push({ id: 'c' });
  const again = await (await start())();
  assert.deepEqual(again.body.positions, POS);
  assert.deepEqual(again.body.madeFor, { project, version });
  assert.notEqual(again.body.version, version);
});

test('places filled in for new cards keep the older version, moving a card by hand takes the map on screen', async (t) => {
  const { state, call, project } = await layout(t);
  const first = graphVersion(MAP);
  await call({ positions: POS, project, version: first });
  state.map.items.push({ id: 'c' });
  const now = graphVersion(state.map);
  const filled = await call({ positions: { c: { x: 9, y: 9 } }, project, version: now });
  assert.deepEqual(filled.body.madeFor, { project, version: first });
  const moved = await call({ positions: { a: { x: 5, y: 5 } }, project, version: now, arranged: true });
  assert.deepEqual(moved.body.madeFor, { project, version: now });
  assert.deepEqual(moved.body.positions, { a: { x: 5, y: 5 }, c: { x: 9, y: 9 } });
});

test('an older file is still used and its version stays unknown until a card is moved', async (t) => {
  const { file, call, project } = await layout(t, { positions: POS });
  const before = readFileSync(file, 'utf8');
  const read = await call();
  assert.deepEqual([read.body.positions, read.body.madeFor], [POS, null]);
  assert.equal(readFileSync(file, 'utf8'), before);
  const version = graphVersion(MAP);
  assert.equal((await call({ positions: { b: { x: 3, y: 3 } }, project, version })).body.madeFor, null);
  assert.deepEqual((await call({ positions: { b: { x: 4, y: 3 } }, project, version, arranged: true })).body.madeFor, { project, version });
});

test('positions for another project or with a made-up version are refused and nothing is written', async (t) => {
  const { file, call, project } = await layout(t, { positions: POS });
  const before = readFileSync(file, 'utf8');
  assert.equal((await call({ positions: { b: { x: 1, y: 1 } }, project: 'another', version: graphVersion(MAP) })).status, 409);
  assert.equal((await call({ positions: { b: { x: 1, y: 1 } }, project, version: 'newest' })).status, 400);
  assert.equal(readFileSync(file, 'utf8'), before);
});

test('positions made on an older map are refused, nothing is written, and the current map is taken', async (t) => {
  const { file, state, call, project } = await layout(t, { positions: POS });
  const before = readFileSync(file, 'utf8');
  const drawn = graphVersion(MAP);
  state.map.items.push({ id: 'c' });
  for (const version of ['0'.repeat(14), drawn]) {
    const refused = await call({ positions: { b: { x: 1, y: 1 } }, project, version, arranged: true });
    assert.deepEqual([refused.status, refused.body.code], [409, 'map_changed']);
  }
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal((await call({ positions: { b: { x: 1, y: 1 } }, project, version: graphVersion(state.map), arranged: true })).status, 200);
});

test('the merged project map has one revision that follows every source and nothing else', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'suite-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = (dir, items, connections = []) => {
    mkdirSync(join(dir, '.compose/data'), { recursive: true });
    writeFileSync(join(dir, '.compose/data/vision-state.json'), JSON.stringify({ items, connections }));
  };
  const billing = join(root, 'billing');
  const item = (id, status = 'planned') => ({ id, type: 'feature', title: id, status });
  store(root, [item('r1'), item('r2')]);
  store(billing, [item('b1')]);
  const project = { name: 'suite', root, lanes: [{ id: 'money', label: 'Money', module: 'billing' }], modules: [{ name: 'billing', realpath: billing, hasStore: true }] };
  const read = (opts) => buildProjectGraph(project, opts).revision;
  const first = read();
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(read(), first);
  assert.equal(read({ lane: 'money' }), first, 'looking at one lane is the same map');
  store(root, [item('r2'), item('r1')]);
  assert.equal(read(), first, 'the order in the store is not a change');
  store(billing, [item('b1', 'complete')]);
  const second = read();
  assert.notEqual(second, first);
  rmSync(join(billing, '.compose'), { recursive: true });
  assert.ok(![first, second].includes(read()), 'a source that is gone is another map');
});
