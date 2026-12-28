import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { attachReader } from '../server/roadmap-reader.js';
import { attachRoadmapMapRoutes } from '../server/roadmap-map-routes.js';

async function workspace(t) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_map_')));
  const root = join(parent, 'sample');
  function write(name, data) {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  }
  write('.compose/compose.json', {});
  const app = express();
  app.use((req, res, next) => {
    req.workspace = { root, id: 'sample' };
    next();
  });
  attachReader(app);
  attachRoadmapMapRoutes(app, { getRoot: () => root });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(parent, { recursive: true, force: true });
  });
  await once(server, 'listening');
  async function get(path, query = {}, status = 200, workspace = 'sample') {
    const response = await fetch(
      'http://127.0.0.1:' + server.address().port + '/api/roadmap/' + path + '?' + new URLSearchParams(query),
      { headers: { 'X-Compose-Workspace-Id': workspace } },
    );
    const body = await response.json();
    assert.equal(response.status, status, path + ' ' + (body.error ?? response.status));
    return body;
  }
  return { get, write };
}

test('record folders support readable phases, pinned evidence and invalidation after external changes', async (t) => {
  const { get, write } = await workspace(t);
  const phase = '2.0.x improvements / delivery + integration',
    code = 'APP-' + 'Z'.repeat(132);
  const file = 'docs/features/' + code + '/feature.json';
  write(file, { code, description: 'Full title', phase, status: 'PLANNED' });
  write('docs/features/' + code + '/plan.md', 'The saved plan');
  write('docs/features/EMPTY-1/design.md', 'no status');
  const { cut, revision } = await get('reader');
  assert.deepEqual((await get('map/names')).names, [code]); // EMPTY-1 has no record: a link to it does not open the roadmap
  const first = await get('map', { cut });
  assert.equal(first.scope.revision, revision);
  assert.equal(first.scope.tasks, null);
  assert.equal(first.not_parsed.count, 1);
  assert.equal(first.children[0].title, phase);
  const group = await get('map', { block: first.children[0].id, cut });
  assert.equal(group.children[0].canonicalId, code);
  assert.equal(group.children[0].children, null);
  const find = await get('map/find', { q: 'Full title' });
  assert.equal(find.scope.cut, cut);
  assert.equal(find.counts.feature, 1);
  assert.equal((await get('map/find', { q: 'EMPTY-1', cut })).evidence.excluded.total, 1);
  assert.equal((await get('map/entry', { id: code, part: 'plan', cut })).plan.text, 'The saved plan');
  assert.equal((await get('map', { feature: code, cut })).total, null);
  assert.equal((await get('map/units', { cut })).records[code].canonicalId, code);
  assert.match((await get('map/units', { cut })).project_root, /^\//); // whose roadmap this is (A08 F8)
  await get('map', { cut }, 409, 'other');
  await get('map', { block: '../private', cut }, 400);
  write(file, { code, description: 'Renamed', phase, status: 'COMPLETE' });
  await get('map/find', { q: code, cut }, 409);
  const changed = await get('map/find', { q: 'Renamed' });
  assert.equal(changed.matches[0].status, 'COMPLETE');
  write('docs/features/EMPTY-1/feature.json', { code: 'EMPTY-1', description: 'Added', status: 'PLANNED' });
  await get('map', { cut: changed.scope.cut }, 409);
  assert.equal((await get('map')).scope.features, 2);
});

test('a portfolio resolves equal short names to different plans and never opens an unqualified fallback', async (t) => {
  const { get, write } = await workspace(t);
  write('.compose/roadmap-portfolio.json', { version: 1, products: ['api', 'ui'].map((id) => ({ id, root: id })) });
  for (const id of ['api', 'ui']) {
    const dir = id + '/docs/features/SHIP-1/';
    write(dir + 'feature.json', {
      code: 'SHIP-1',
      description: id + ' release',
      status: 'PLANNED',
      level: 'feature',
      links: [],
    });
    write(dir + 'plan.md', id + ' evidence');
  }
  write('docs/features/SHIP-1/plan.md', 'outside selected project');
  write('ui/docs/features/ONLY-1/feature.json', { code: 'ONLY-1', description: 'one owner', status: 'PLANNED', level: 'feature', links: [] });
  // The names a link may open: the short name of two plans is none of them, that of one plan is.
  const { names } = await get('map/names');
  assert.deepEqual([...names].sort(), ['ONLY-1', 'api:SHIP-1', 'ui:ONLY-1', 'ui:SHIP-1']);
  const { cut } = await get('reader');
  const hits = await get('map/find', { cut, q: 'SHIP-1' });
  assert.equal(hits.counts.feature, 2);
  for (const id of ['api:SHIP-1', 'ui:SHIP-1']) {
    const detail = await get('map/entry', { cut, id });
    assert.equal(detail.canonicalId, id);
    assert.equal(detail.plan.exists, true);
    assert.equal((await get('map/entry', { cut, id, part: 'plan' })).plan.text, id.split(':')[0] + ' evidence');
    assert.equal((await get('map', { feature: id, cut })).total, null);
  }
  await get('map/entry', { cut, id: 'SHIP-1', part: 'plan' }, 404);
  await get('map/entry', { cut, id: 'api:../SHIP-1', part: 'plan' }, 400);
  write('ui/docs/features/SHIP-1/plan.md', 'Revised');
  await get('map/entry', { cut, id: 'ui:SHIP-1', part: 'plan' }, 409);
  assert.equal((await get('map/entry', { id: 'ui:SHIP-1', part: 'plan' })).plan.text, 'Revised');
});

test('a phase named @archive opens its own features and adding a plan expires the cut', async (t) => {
  const { get, write } = await workspace(t);
  write('docs/features/A-1/feature.json', {
    code: 'A-1',
    description: 'Archived design',
    status: 'PLANNED',
    phase: '@archive',
  });
  const { cut } = await get('reader');
  const page = await get('map', { cut, block: '@archive' });
  assert.deepEqual(
    page.children.map((f) => f.id),
    ['A-1'],
  );
  const query = { id: 'A-1', part: 'plan' };
  assert.equal((await get('map/entry', { cut, ...query })).plan.exists, false);
  write('docs/features/A-1/plan.md', 'New plan');
  await get('map', { cut }, 409);
  assert.equal((await get('map/entry', query)).plan.text, 'New plan');
});
