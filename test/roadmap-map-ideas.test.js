/**
 * roadmap-map-ideas.test.js — GET /api/roadmap/map/ideas answers with the single ideas of a group (B-MI3).
 * Real idea store, real records file, real route. A count that is not a number is unknown, never added up, and
 * whatever matches nothing carries the reason.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import express from 'express';
import { attachRoadmapMapRoutes } from '../server/roadmap-map-routes.js';
import { TEST_RECORDS_FILE } from '../lib/roadmap-map.js';
import { addIdea, ideaboxContext } from '../lib/fluid/ideabox-ops.js';
import { importIdeabox } from '../lib/fluid/import-ideabox.js';
import { deriveId } from '../lib/discover-workspaces.js';

const LONG = 'Paper about the way people sort their notes, told in many more words than a table row has room for';
const IDEAS = `# Ideabox

## Ideas

### Checkout

#### IDEA-1 — Faster pay page
**Status:** NEW

#### IDEA-2 — Save the card
**Status:** NEW

### ${LONG}

#### IDEA-3 — Sort by colour
**Status:** NEW
`;

async function project(t, clusters, { ideas = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'map-ideas-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.compose'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ roadmap: { records: 'map/records.json' } }));
  mkdirSync(join(root, 'map'));
  cpSync(TEST_RECORDS_FILE, join(root, 'map/records.json'));
  writeFileSync(join(root, 'map/idea-clusters.json'), JSON.stringify({ clusters }));
  if (ideas) {
    const ctx = await ideaboxContext(root);
    mkdirSync(dirname(ctx.ideaboxPath), { recursive: true });
    writeFileSync(ctx.ideaboxPath, IDEAS);
    const done = await importIdeabox(ctx.provider, { markdown: IDEAS, path: ctx.ideaboxPath });
    assert.ok(done);
  }
  const app = express();
  attachRoadmapMapRoutes(app, { getRoot: () => root, warn: () => {} });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => server.close());
  const get = async (q) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${q}`);
    return { status: res.status, body: await res.json() };
  };
  return { root, get };
}
const row = (cluster, ideas, more = {}) => ({ line: 3, cluster, ideas, new: 1, promoted: 0, killed: 0, other: 0, block: '2', ...more });

test('a group found by its name answers with its ideas by id, title and status', async (t) => {
  const { root, get } = await project(t, [row('Checkout', 2)]);
  const { body } = await get('/api/roadmap/map/ideas?block=2');
  assert.equal(body.count, 2);
  assert.equal(body.workspace, deriveId({ root }).id);
  assert.deepEqual(body.clusters[0].refs, [
    { id: 'IDEA-1', title: 'Faster pay page', status: 'NEW' },
    { id: 'IDEA-2', title: 'Save the card', status: 'NEW' },
  ]);
  assert.deepEqual(body.clusters[0].unmatched, []);
});

test('a row that lists its ideas is counted, and a listed id nobody recorded is named with the reason', async (t) => {
  const { get } = await project(t, [row('Any name', ['IDEA-1', 'IDEA-77'])]);
  const { body } = await get('/api/roadmap/map/ideas?block=2');
  assert.equal(body.count, 2);
  assert.equal(body.clusters[0].ideas, 2);
  assert.deepEqual(body.clusters[0].refs.map((r) => r.id), ['IDEA-1']);
  assert.deepEqual(body.clusters[0].unmatched, [{ id: 'IDEA-77', reason: 'No idea with this number is recorded.' }]);
  const map = (await get('/api/roadmap/map')).body;
  assert.equal(map.children.find((n) => n.id === '2').ideas.count, 2);
});

test('a count that is not a number is unknown for the group and the block, never 0 and never glued together', async (t) => {
  const { get } = await project(t, [row('Checkout', 2), row('Gone', 'many')]);
  const { body } = await get('/api/roadmap/map/ideas?block=2');
  assert.equal(body.count, null);
  assert.deepEqual(body.clusters.map((c) => c.ideas), [2, null]);
  assert.equal(body.clusters[1].reason, 'Ideas has no group with this name.');
  assert.equal((await get('/api/roadmap/map')).body.children.find((n) => n.id === '2').ideas.count, null);
});

test('a name the table cut off finds its one group, a short start of a name does not', async (t) => {
  const { get } = await project(t, [row(LONG.slice(0, 90), 1), row('Check', 2)]);
  const { body } = await get('/api/roadmap/map/ideas?block=2');
  const cut = body.clusters.find((c) => c.cluster.startsWith('Paper'));
  assert.deepEqual(cut.refs.map((r) => r.id), ['IDEA-3']);
  assert.equal(body.clusters.find((c) => c.cluster === 'Check').reason, 'Ideas has no group with this name.');
});

test('a count that no longer fits the recorded ideas says so', async (t) => {
  const { get } = await project(t, [row('Checkout', 5)]);
  const [c] = (await get('/api/roadmap/map/ideas?block=2')).body.clusters;
  assert.equal(c.ideas, 5);
  assert.equal(c.refs.length, 2);
  assert.equal(c.reason, 'The map counted 5, Ideas holds 2 now.');
});

test('a new idea is there on the next read, and reading writes nothing', async (t) => {
  const { root, get } = await project(t, [row('Checkout', ['IDEA-4'])]);
  assert.equal((await get('/api/roadmap/map/ideas?block=2')).body.clusters[0].refs.length, 0);
  await addIdea(await ideaboxContext(root), { title: 'Fourth' });
  assert.equal((await get('/api/roadmap/map/ideas?block=2')).body.clusters[0].refs[0].title, 'Fourth');
  const empty = await project(t, [row('Checkout', 2)], { ideas: false });
  const { status, body } = await empty.get('/api/roadmap/map/ideas?block=2');
  assert.equal(status, 200);
  assert.equal(body.clusters[0].reason, 'Ideas has no group with this name.');
  assert.equal(existsSync(join(empty.root, '.compose/data')), false);
  assert.equal(existsSync(dirname((await ideaboxContext(empty.root)).provider.recordsDir)), false);
});

test('ideas that cannot be read keep the counts and say why', async (t) => {
  const { root, get } = await project(t, [row('Checkout', 2)]);
  const cfg = join(root, '.compose/compose.json');
  writeFileSync(cfg, JSON.stringify({ roadmap: { records: 'map/records.json' }, fluid: { provider: 'nothing-like-this' } }));
  const { status, body } = await get('/api/roadmap/map/ideas?block=2');
  assert.equal(status, 200);
  assert.equal(body.count, 2);
  assert.deepEqual(body.clusters[0].refs, []);
  assert.equal(body.clusters[0].reason, 'The ideas could not be read.');
});
