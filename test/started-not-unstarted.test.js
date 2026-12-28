/**
 * COMP-V2-ACCEPTANCE-FIXES-1, fix 22, point 5: nobody reads "Not started" of a feature whose build failed. A failed build
 * puts the record back to planned (it can be started again), its item says how it went: Home, the Roadmap and the map say that.
 * F-2 is one a person killed. A build turned down at an approval leaves its item planned (fix 24, gate-answered-elsewhere-build.test.js).
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import express from 'express';
import { attachEffortsRoutes } from '../server/efforts-routes.js';
import { attachRoadmapMapRoutes } from '../server/roadmap-map-routes.js';
import { attachReader } from '../server/roadmap-reader.js';
import { composedRoadmaps } from '../lib/roadmap-reader/composition.js';

const TEXT = '# Roadmap\n\n## Work\n\n' + ['F-1', 'F-2', 'F-3', 'F-4', 'F-5'].map((id) => `### ${id} — Piece ${id}\n**Status:** PLANNED\n\n`).join('');
const WORDS = { 'F-1': 'blocked', 'F-2': 'killed', 'F-3': 'in_progress', 'F-4': 'planned' }; // F-5 has no item at all
const SHOWN = { 'F-1': 'BLOCKED', 'F-2': 'KILLED', 'F-3': 'IN_PROGRESS', 'F-4': 'PLANNED', 'F-5': 'PLANNED' };
const home = realpathSync(mkdtempSync(join(tmpdir(), 'started-')));
const servers = [];
const put = (root, file, value) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
};
const items = (root, words) => put(root, '.compose/data/vision-state.json', { connections: [], gates: [],
  items: Object.entries(words).map(([code, status]) => ({ id: 'i-' + code, type: 'feature', title: code, status, lifecycle: { featureCode: code } })) });

async function project(name, config) {
  const root = join(home, name);
  put(root, '.compose/compose.json', { workspaceId: name, ...config });
  if (config.paths?.roadmap) put(root, 'docs/ROADMAP.md', TEXT);
  for (const id of Object.keys(SHOWN)) put(root, `docs/features/${id}/feature.json`, { code: id, description: 'Piece ' + id, status: 'PLANNED' });
  items(root, WORDS);
  const app = express();
  app.use((req, res, next) => { req.workspace = { root, id: name }; next(); });
  attachEffortsRoutes(app, { env: { HOME: join(home, 'none') }, deps: { warn: () => {}, loadSeats: async () => ({ seats: [] }), paths: {
    opsRoot: join(home, 'ops'), targetRoot: root, stratumRoot: join(home, 'flows'), claimsDir: join(home, 'claims'),
    ownerQueueFile: join(home, 'owner.jsonl'), recordsFile: join(home, 'records.json') } } });
  attachReader(app, { resolveKnownWorkspace: () => null });
  attachRoadmapMapRoutes(app, { getRoot: () => root, warn: () => {} });
  const server = app.listen(0, '127.0.0.1');
  servers.push(server);
  await new Promise((done) => server.once('listening', done));
  const read = async (path) => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + path, { headers: { 'X-Compose-Workspace-Id': name } });
    assert.equal(res.status, 200, path);
    return res.json();
  };
  return { root, read };
}
const places = {};
before(async () => {
  places.folders = await project('folders', {});
  places.text = await project('text', { paths: { roadmap: 'docs/ROADMAP.md', features: 'docs/features' }, roadmap: { narrative: true, status_source: 'record' } });
});
after(() => { for (const server of servers) server.close(); rmSync(home, { recursive: true, force: true }); });
const words = (rows, word) => Object.fromEntries(rows.map((row) => [row.id, word(row)]).sort());
const shown = (row) => row.shown ?? row.status;

for (const kind of ['folders', 'text']) {
  test(kind + ': Home and the Roadmap say what the item says, the record stays planned', async () => {
    const { read } = places[kind];
    assert.deepEqual(words((await read('/api/efforts')).projectWork.items, (row) => row.status), SHOWN);
    const { features } = await read('/api/roadmap/reader');
    assert.deepEqual(words(features, shown), SHOWN);
    assert.ok(features.every((row) => row.status === 'PLANNED'), 'what may be started again reads the record');
  });

  test(kind + ': the map, its counts, its search and one entry say the same', async () => {
    const { read } = places[kind];
    const block = (await read('/api/roadmap/map')).children[0];
    assert.deepEqual(block.by_status, { BLOCKED: 1, KILLED: 1, IN_PROGRESS: 1, PLANNED: 2 });
    assert.deepEqual(words((await read('/api/roadmap/map?block=' + encodeURIComponent(block.id))).children, (row) => row.status), SHOWN);
    assert.deepEqual(words((await read('/api/roadmap/map/find?q=piece')).matches, (row) => row.status), SHOWN);
  });
}

test('a new start and a good end are read at the next look, without a change of the record', async () => {
  const { root, read } = places.folders;
  items(root, { ...WORDS, 'F-1': 'in_progress' });
  assert.equal((await read('/api/efforts')).projectWork.items.find((row) => row.id === 'F-1').status, 'IN_PROGRESS');
  assert.equal((await read('/api/roadmap/map')).children[0].by_status.IN_PROGRESS, 2);
  put(root, 'docs/features/F-1/feature.json', { code: 'F-1', description: 'Piece F-1', status: 'COMPLETE' });
  items(root, { ...WORDS, 'F-1': 'complete' });
  assert.equal((await read('/api/efforts')).projectWork.items.find((row) => row.id === 'F-1').status, 'COMPLETE');
  put(root, 'docs/features/F-1/feature.json', { code: 'F-1', description: 'Piece F-1', status: 'PLANNED' });
  items(root, WORDS);
});

test('the combined roadmap takes the word of the project that owns the piece', () => {
  const { root } = places.folders;
  put(root, '.compose/roadmap.json', { version: 1, workspaces: [] });
  const [one] = composedRoadmaps([{ id: 'folders', root, member: null }]).workspaces;
  assert.deepEqual(words(one.rows, shown), SHOWN);
});

test('item statuses that cannot be read are said, and the records are shown', async (t) => {
  const { root, read } = places.folders;
  const said = t.mock.method(console, 'warn', () => {});
  put(root, '.compose/data/vision-state.json', '{ cut off');
  assert.ok((await read('/api/efforts')).projectWork.items.every((row) => row.status === 'PLANNED'));
  assert.match(said.mock.calls.map((call) => call.arguments.join(' ')).join('\n'), /WARNING.*item/);
  items(root, WORDS);
});
