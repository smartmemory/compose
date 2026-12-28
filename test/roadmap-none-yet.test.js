// A project without a roadmap is no failed read (COMP-V2-ACCEPTANCE-FIXES-1, rows 10 and 16).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { attachReader } from '../server/roadmap-reader.js';
import { mapSnapshots } from '../server/roadmap-map-snapshot.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { attachBuildRoutes } from '../server/build-routes.js';
import { noRoadmapYet } from '../lib/roadmap-start.js';
import { resolveRecordsPath } from '../server/roadmap-map-routes.js';

const RECORD = JSON.stringify({ code: 'DEMO-1', description: 'Show a greeting', status: 'PLANNED' });
const EMPTY_TEXT = '# Demo Roadmap\n\n## Phase 1: Start\n\n| # | Feature | Item | Status |\n|---|---|---|---|\n';
const TEMPLATE = readFileSync(new URL('../templates/ROADMAP.md', import.meta.url), 'utf8');
const NONE = /^This project has no roadmap yet\. It starts with its first item:/;

async function project(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'compose-none-yet-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries({ '.compose/compose.json': '{"version":2}', ...files })) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  const app = express();
  app.use((req, res, next) => { req.workspace = { root, id: 'demo' }; next(); });
  attachReader(app);
  attachBuildRoutes(app, { getTargetRoot: () => root, getDataDir: () => join(root, '.compose/data') });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const get = async (path) => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + path, { headers: { 'X-Compose-Workspace-Id': 'demo' } });
    return { status: res.status, body: await res.json() };
  };
  return { root, get };
}

for (const [name, files] of [['nothing at all', {}], ['a roadmap text without an item', { 'ROADMAP.md': EMPTY_TEXT }],
  ['only the example rows of a fresh setup', { 'ROADMAP.md': TEMPLATE }]]) {
  test('a project with ' + name + ' has no roadmap yet, and every reader says how one starts', async (t) => {
    const { root, get } = await project(t, files);
    const read = await get('/api/roadmap/reader');
    assert.deepEqual([read.status, read.body.code], [404, 'NO_ROADMAP']);
    assert.match(read.body.error, NONE);
    const all = await get('/api/build/all-check');
    assert.equal(all.status, 404);
    assert.match(all.body.error, NONE);
    assert.throws(() => resolveRecordsPath(root, { warn: () => {}, testFallback: false }), (e) => NONE.test(e.message));
  });
}

test('a row somebody wrote without a code is a roadmap', async (t) => {
  const { root } = await project(t, { 'ROADMAP.md': TEMPLATE.replace('Project setup — repo, dependencies, CI', 'Print the greeting') });
  assert.equal(noRoadmapYet(root), false);
});

test('the map of a project that keeps its items in folders: none yet goes to the friendly answer, a broken item is a failed read', async (t) => {
  for (const [files, expected] of [[{ 'docs/features/.keep': '' }, 'passed on'], [{ 'docs/features/DEMO-1/feature.json': '{broken' }, 503]]) {
    const { root } = await project(t, files);
    const app = express();
    app.use(mapSnapshots(() => root), (_req, res) => res.json('passed on'));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    t.after(() => server.close());
    const res = await fetch('http://127.0.0.1:' + server.address().port, { headers: { 'X-Compose-Workspace-Id': deriveId({ root: realpathSync(root) }).id } });
    assert.equal(res.ok ? await res.json() : res.status, expected);
  }
});

test('a roadmap that is there and cannot be read is a failed read', async (t) => {
  const { get } = await project(t, { 'docs/features/DEMO-1/feature.json': '{broken' });
  const read = await get('/api/roadmap/reader');
  assert.equal(read.status, 500);
  assert.equal(read.body.code, undefined);
});

test('one recorded item without Git history is a roadmap with no recorded change', async (t) => {
  const { root, get } = await project(t, { 'docs/features/DEMO-1/feature.json': RECORD });
  const read = await get('/api/roadmap/reader');
  assert.equal(read.status, 200);
  const history = await get('/api/roadmap/reader/history?cut=' + read.body.cut);
  assert.deepEqual([history.status, history.body.revisions], [200, []]);
  assert.throws(() => resolveRecordsPath(root, { warn: () => {}, testFallback: false }), /^Error: The map does not know the roadmap of this project\./);
});
