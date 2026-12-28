import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { attachReader } from '../server/roadmap-reader.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { projectRoadmap, exportRelationships } from '../lib/roadmap-reader/relationships.js';
import { catalog, dependencyPlan } from '../src/components/roadmap/reader/model.js';
import { network } from '../src/components/roadmap/reader/network.js';

test('one project cut: only agreed edges reach overview, graph, detail, unlocks and export', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'compose-projection-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['.compose', 'docs/features/SHIP-1']) mkdirSync(join(root, dir), { recursive: true });
  const write = (file, data) =>
    writeFileSync(join(root, file), typeof data === 'string' ? data : JSON.stringify(data));
  write('.compose/compose.json', {
    paths: { roadmap: 'docs/ROADMAP.md' },
    roadmap: { narrative: true, status_source: 'record' },
  });
  const section = (id, deps = '') =>
    '### ' + id + ' — Feature\n**Status:** PLANNED\n' + (deps ? '**Depends On:** ' + deps + '\n' : '') + '\n';
  write(
    'docs/ROADMAP.md',
    section('BASE-1') +
      section('MORE-1') +
      section('SHIP-1', 'BASE-1, MORE-1') +
      section('WAIT-1') +
      section('INFO-1'),
  );
  write('docs/features/SHIP-1/feature.json', {
    code: 'SHIP-1',
    status: 'PLANNED',
    links: [
      { kind: 'depends_on', to_code: 'BASE-1' },
      { kind: 'related', to_code: 'INFO-1' },
    ],
  });
  write(
    'docs/roadmap-graph.html',
    "const edges = [\n{ source: 'MORE-1', target: 'WAIT-1', type: 'dep' },\n{ source: 'INFO-1', target: 'WAIT-1', type: 'informs' },\n];",
  );
  const raw = capture(root).data;
  assert.deepEqual(raw.features.find((f) => f.id === 'WAIT-1').depends_on, ['MORE-1']);
  const app = express();
  app.use((req, res, next) => {
    req.workspace = { root, id: 'demo' };
    next();
  });
  attachReader(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const read = (path = '', id = 'demo') =>
    fetch('http://127.0.0.1:' + server.address().port + '/api/roadmap/reader' + path, {
      headers: { 'X-Compose-Workspace-Id': id },
    });
  const data = await (await read()).json();
  const index = catalog(data.features);
  assert.deepEqual(index.byId.get('SHIP-1').depends_on, ['BASE-1']);
  assert.deepEqual(index.byId.get('WAIT-1').depends_on, []);
  assert.equal(index.byId.get('WAIT-1').review[0].id, 'MORE-1');
  assert.equal(dependencyPlan(index, 'WAIT-1').steps, null);
  assert.deepEqual(index.next.get('MORE-1'), []);
  assert.deepEqual(index.next.get('BASE-1'), ['SHIP-1']);
  const graph = network(data.blocks, index);
  assert.deepEqual(graph.links, [{ from: 'BASE-1', to: 'SHIP-1', count: 1 }]);
  const path = '/export?cut=' + data.cut;
  write('docs/ROADMAP.md', section('CHANGED-1'));
  const exported = await (await read(path)).json();
  assert.equal(exported.revision, data.revision);
  assert.deepEqual(exported.dependencies, [{ from: 'BASE-1', to: 'SHIP-1' }]);
  assert.equal(exported.review.length, 2);
  assert.equal((await read(path, 'wrong')).status, 409);
  assert.equal((await read('/export?cut=expired')).status, 409);
});

test('canonical feature folders resolve aliases and preserve hierarchy without adding parent dependencies', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'compose-model-map-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (code, fields) => {
    const dir = join(root, 'docs/features', code);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'feature.json'),
      JSON.stringify({ code, description: code, status: 'PLANNED', links: [], ...fields }),
    );
  };
  put('GROUP-1', { level: 'initiative' });
  put('WORK-1', { level: 'feature', parent: 'GROUP-1' });
  put('STEP-1', { level: 'task', parent: 'WORK-1', aliases: ['WORK-1a'] });
  put('DELIVER-1', { level: 'feature', links: [{ kind: 'depends_on', to_code: 'STEP-1' }] });
  const data = capture(root).data;
  const index = catalog(data.features);
  assert.equal(index.resolve('WORK-1a').id, 'STEP-1');
  assert.equal(index.resolve('WORK-1a').itemParent, 'WORK-1');
  assert.equal(index.resolve('WORK-1a').parent, 'GROUP-1');
  assert.deepEqual(index.next.get('STEP-1'), ['DELIVER-1']);
  assert.deepEqual(index.next.get('WORK-1'), []);
  assert.equal(dependencyPlan(index, 'DELIVER-1').steps, 2);
  put('CYCLE-1', { level: 'feature', links: [{ kind: 'depends_on', to_code: 'CYCLE-1' }] });
  put('LOST-1', { level: 'feature', links: [{ kind: 'depends_on', to_code: 'GONE-1' }] });
  put('RING-1', { level: 'feature', links: [{ kind: 'depends_on', to_code: 'RING-2' }] });
  put('RING-2', { level: 'feature', links: [{ kind: 'depends_on', to_code: 'RING-1' }] });
  put('AFTER-1', { level: 'feature', links: [{ kind: 'depends_on', to_code: 'RING-2' }] });
  // The page stays (F-15): each broken link is named on its own item, and what waits for it does not look ready.
  const broken = catalog(capture(root).data.features);
  const says = Object.fromEntries([...broken.byId.values()].filter((row) => row.linkFaults).map((row) => [row.id, row.linkFaults]));
  assert.deepEqual(Object.keys(says).sort(), ['CYCLE-1', 'LOST-1', 'RING-1', 'RING-2']);
  assert.deepEqual(says['LOST-1'], ['LOST-1 depends on GONE-1, which is not in this roadmap. Remove this link, or add GONE-1.']);
  assert.match(says['CYCLE-1'][0], /depends on itself/);
  assert.match(says['RING-1'][0], /circle of items/);
  assert.equal(broken.byId.get('WORK-1').status, 'PLANNED');
  assert.deepEqual(dependencyPlan(broken, 'LOST-1').missing, ['GONE-1']);
});

test('separate unresolved references from held claims and propagate uncertainty to downstream targets', () => {
  const row = (id, fields) => ({ id, status: 'PLANNED', depends_on: [], ...fields });
  const data = projectRoadmap({
    blocks: [],
    references: [],
    features: [
      row('BASE-1'),
      row('OLD-1', { status: 'SUPERSEDED' }),
      row('DUP-1', { ambiguous: true }),
      row('BROKEN-1', { invalidRecord: true }),
      row('BUILD-1', {
        depends_on: ['BASE-1', 'OLD-1', 'DUP-1', 'BROKEN-1', 'TEXT-1', 'MISSING-1'],
        alternative: ['BASE-1', 'OLD-1', 'DUP-1', 'BROKEN-1', 'FILE-1', 'MISSING-1'],
        graphDifference: ['FILE-1', 'HTML-1', 'HTML-1'],
      }),
      row('SHIP-1', { depends_on: ['BUILD-1'] }),
    ],
  });
  const exported = exportRelationships(data);
  assert.deepEqual(exported.dependencies, [
    { from: 'BASE-1', to: 'BUILD-1' },
    { from: 'BUILD-1', to: 'SHIP-1' },
  ]);
  assert.deepEqual(exported.unresolved, [{ from: 'MISSING-1', to: 'BUILD-1' }]);
  assert.deepEqual(
    exported.review.map(({ from, reason }) => [from, reason]),
    [
      ['OLD-1', 'retired'],
      ['DUP-1', 'duplicate'],
      ['BROKEN-1', 'invalid-record'],
      ['TEXT-1', 'roadmap-only'],
      ['FILE-1', 'record-only'],
      ['HTML-1', 'graph-only'],
    ],
  );
  const plan = dependencyPlan(catalog(data.features), 'SHIP-1');
  assert.deepEqual(plan.conflicts, ['BUILD-1']);
  assert.deepEqual(plan.missing, ['MISSING-1']);
  assert.equal(plan.steps, null);
});
