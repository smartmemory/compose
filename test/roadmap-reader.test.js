// COMP-ROOM-ROADMAP · real workspace files, commit history, HTTP and dependency traversal.
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import express from 'express';
import { attachReader } from '../server/roadmap-reader.js';
import { dependencyPlan, catalog } from '../src/components/roadmap/reader/model.js';

test('039/045/041/050/118 · one scoped read, evidence and dated revisions without a running fleet', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'compose-reader-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (file, data) => writeFileSync(join(root, file), data);
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-C',
        root,
        '-c',
        'user.name=Reader',
        '-c',
        'user.email=test@example.org',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { env: { PATH: process.env.PATH, HOME: root } },
    );
  mkdirSync(join(root, '.compose/data'), { recursive: true });
  mkdirSync(join(root, 'docs/features/SHIP-1'), { recursive: true });
  put('.compose/compose.json', JSON.stringify({ paths: { roadmap: 'docs/ROADMAP.md' } }));
  put('docs/features/SHIP-1/plan.md', '# Delivery');
  symlinkSync(join(root, '.compose/compose.json'), join(root, 'docs/features/SHIP-1/design.md'));
  git('init', '-q');
  for (const status of ['PLANNED', 'BLOCKED']) {
    put('docs/ROADMAP.md', '### SHIP-1 — Ship product\n**Status:** ' + status + '\n**Depends On:** BASE-1 · Design: [design](features/SHIP-1/design.md)\n');
    git('add', 'docs/ROADMAP.md');
    git('commit', '-qm', status);
  }
  put(
    '.compose/data/feature-events.jsonl',
    [
      '{"ts":"2026-01-01T00:00:00Z","tool":"add_roadmap_entry","code":"SHIP-1","actor":"Author"}',
      '{"ts":"2026-01-02T00:00:00Z","tool":"launch.requested","code":"SHIP-1"}',
      '{bad',
    ].join('\n'),
  );
  const app = express();
  app.use((req, res, next) => {
    req.workspace = { root, id: 'example' };
    next();
  });
  attachReader(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const read = (path = '', id = 'example') =>
    fetch('http://127.0.0.1:' + server.address().port + '/api/roadmap/reader' + path, {
      headers: { 'X-Compose-Workspace-Id': id },
    });
  assert.equal((await read('', 'other')).status, 409);
  const snapshot = await (await read()).json();
  assert.deepEqual(
    snapshot.features.map((f) => f.id),
    ['SHIP-1'],
  );
  assert.deepEqual(snapshot.features[0].depends_on, ['BASE-1']);
  const prefix = '?cut=' + snapshot.cut;
  const report = await (await read('/history' + prefix)).json();
  assert.equal((await read('/history' + prefix + '&before=HEAD')).status, 400);
  assert.equal(report.next, null);
  assert.equal(report.events.length, 1);
  assert.equal(report.invalid, 1);
  assert.equal(report.revisions.length, 2);
  assert.equal(report.revisions[0].changes[0].before.status, 'PLANNED');
  assert.equal(report.revisions[0].changes[0].after.status, 'BLOCKED');
  const file = (name) => read('/file' + prefix + '&id=SHIP-1&name=' + name);
  assert.equal((await (await file('plan.md')).json()).text, '# Delivery');
  assert.match((await (await file('entry')).json()).text, /Ship product/);
  assert.equal((await file('design.md')).status, 404);
  assert.equal((await file('../compose.json')).status, 404);
  put('docs/features/SHIP-1/plan.md', '# Revised');
  assert.equal((await file('plan.md')).status, 409);
  assert.equal(existsSync(join(root, '.compose/data/roadmap-records.json')), false);
});

test('042/013/005 · ties, joins, cycles and unresolved prerequisites', () => {
  const plan = (edges) =>
    dependencyPlan(
      catalog(Object.entries(edges).map(([id, depends_on]) => ({ id, depends_on, status: 'PLANNED' }))),
      'D',
    );
  const graph = plan({ A: [], B: ['A'], C: ['A'], D: ['B', 'C'] });
  assert.equal(graph.steps, 3);
  assert.deepEqual([...graph.longest].sort(), ['A', 'B', 'C', 'D']);
  assert.equal(graph.tied, true);
  assert.equal(graph.joins, 1);
  assert.equal(plan({ D: ['C'], C: ['D'] }).cycle, true);
  assert.equal(plan({ D: ['C'], C: ['D'] }).steps, null);
  const partial = plan({ D: ['X'] });
  assert.deepEqual(partial.missing, ['X']);
  assert.equal(partial.steps, null);
});

test('record-owned status, conflicting prerequisites and outside files stay distinct', async (t) => {
  const { capture } = await import('../lib/roadmap-reader/snapshot.js');
  const root = mkdtempSync(join(tmpdir(), 'compose-reader-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.compose'));
  writeFileSync(
    join(root, '.compose/compose.json'),
    JSON.stringify({
      paths: { roadmap: 'docs/ROADMAP.md' },
      roadmap: { narrative: true, status_source: 'record' },
    }),
  );
  for (const code of ['SHIP-1', 'OLD-1']) {
    mkdirSync(join(root, 'docs/features', code), { recursive: true });
    writeFileSync(
      join(root, 'docs/features', code, 'feature.json'),
      JSON.stringify({
        code,
        status: 'BLOCKED',
        depends_on: ['OLD-1'],
        planningFactors: { version: 1, remainingMinutes: 30 },
      }),
    );
  }
  writeFileSync(
    join(root, 'docs/ROADMAP.md'),
    '### SHIP-1 — Ship\n**Status:** PLANNED\n\n### TEST-1 — Loop\n**Status:** PLANNED\n**Depends On:** TEST-1\n',
  );
  const { data } = capture(root);
  const index = catalog(data.features);
  assert.deepEqual(data.extra, ['OLD-1']);
  assert.deepEqual(index.byId.get('SHIP-1').planningFactors, { version: 1, remainingMinutes: 30 });
  assert.equal(index.byId.get('SHIP-1').status, 'BLOCKED');
  assert.deepEqual(index.byId.get('SHIP-1').alternative, ['OLD-1']);
  assert.equal(dependencyPlan(index, 'SHIP-1').steps, null);
  assert.equal(dependencyPlan(index, 'TEST-1').cycle, true);

  writeFileSync(
    join(root, 'docs/features/SHIP-1/feature.json'),
    JSON.stringify({ code: 'SHIP-1', status: 'BLOCKED', planningFactors: { version: 1, remainingMinutes: -2 } }),
  );
  const invalid = capture(root).data.features.find((item) => item.id === 'SHIP-1');
  assert.equal(invalid.status, 'BLOCKED');
  assert.equal(invalid.invalidRecord, true);
  assert.equal(invalid.planningFactors, undefined);
  assert.match(invalid.statusNote, /Invalid planning factors/);
});

test('118 · compare only contiguous pairs, excluding ambiguous records and net zero changes', async () => {
  const { compare } = await import('../src/components/roadmap/reader/historyModel.js');
  const row = { title: 'A feature', status: 'PLANNED' };
  const revisions = [
    { sha: 'c', base: 'b', omitted: ['ambiguous'], changes: [{ id: 'temporary', before: row, after: null }] },
    {
      sha: 'b',
      base: 'a',
      omitted: [],
      changes: ['ambiguous', 'temporary', 'kept'].map((id) => ({ id, before: null, after: row })),
    },
    { sha: 'a' },
  ];
  assert.deepEqual(
    compare(revisions, 2, 0).rows.map((c) => c.id),
    ['kept'],
  );
  assert.equal(compare(revisions, 0, 2), null);
  revisions[0].base = 'unrelated';
  assert.equal(compare(revisions, 2, 0), null);
});
