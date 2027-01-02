// COMP-ROOM-ROADMAP · real workspace files, commit history, HTTP and dependency traversal.
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync, existsSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import express from 'express';
import { attachReader } from '../server/roadmap-reader.js';
import { enrolledFeatures } from '../lib/roadmap-reader/enrolled-feature.js';
import { readPortfolio } from '../lib/roadmap-reader/snapshot.js';
import { dependencyPlan, catalog } from '../src/components/roadmap/reader/model.js';
import { compareLinks } from '../src/components/roadmap/reader/trackerLinks.js';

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

test('a link that only the roadmap or only the tracker has is named, and a code of two projects is not guessed', () => {
  const rows = [['app:A-1', []], ['app:B-1', ['app:A-1']], ['app:C-1', ['app:B-1']], ['app:BASE-1', []], ['data:BASE-1', ['app:A-1']]]
    .map(([id, depends_on]) => ({ id, code: id.split(':')[1], depends_on }));
  const items = ['A-1', 'B-1', 'C-1', 'BASE-1'].map(featureCode => ({ id: 't-' + featureCode, featureCode }));
  const link = (from, to, type = 'blocks') => ({ type, fromId: 't-' + from, toId: 't-' + to });
  assert.deepEqual(compareLinks(rows, items, [link('A-1', 'B-1'), link('B-1', 'C-1', 'informs'), link('A-1', 'C-1'), link('A-1', 'BASE-1')]), {
    both: [['app:A-1', 'app:B-1']],
    roadmap: [['app:B-1', 'app:C-1'], ['app:A-1', 'data:BASE-1']],
    tracker: [['app:A-1', 'app:C-1'], ['app:A-1', 'BASE-1']],
  });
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

// A real graph projection and a local simulation share source records but no start authority.
async function targetPlan(t) {
  const { waveProject } = await import('./helpers/wave-project.js');
  const { wavePlan } = await import('../src/components/roadmap/reader/waves.js');
  const { capture } = await import('../lib/roadmap-reader/snapshot.js');
  const { projectRoadmap } = await import('../lib/roadmap-reader/relationships.js');
  const { composedRoadmaps } = await import('../lib/roadmap-reader/composition.js');
  const { checkedPlan } = await import('../lib/roadmap-reader/plan-contract.js');
  const project = waveProject();
  t.after(project.close);
  const read = () => {
    const root = project.root;
    const family = composedRoadmaps([{ id: 'test-waves', root }]);
    const graph = checkedPlan(family);
    const data = { ...projectRoadmap(capture(root, { readOnly: true }).data), sourceRevision: family.workspaces[0].sourceRevision };
    const route = { selection: 'target', target: 'SHIP-1', width: 2 };
    const ctx = { data, route, observations: { rows: [] }, index: catalog(data.features) };
    return { ctx, graph, family, plan: changes => wavePlan({ ...ctx, route: { ...route, ...changes } }) };
  };
  return { ...project, read };
}

test('a wave target takes its shared producer once, keeps both paths and refuses a wider fallback', async t => {
  const project = await targetPlan(t);
  const { plan } = project.read();
  const result = plan();
  assert.equal(result.plan.total, 1);
  assert.equal(result.path.outside, 3);
  assert.equal(result.path.tied, true);
  assert.equal(result.path.edges.filter(e => e.critical).length, 4);
  assert.deepEqual(result.waves.map(w => w.items.map(i => i.row.id)), [['BASE-1'], ['APP-1', 'API-1'], ['SHIP-1']]);
  for (const changes of [{ target: '' }, { target: 'absent' }, { project: 'another' }]) {
    const held = plan(changes);
    assert.equal(held.waves.length, 0);
    assert.equal(held.plan.unavailable, 1);
  }
});

test('two simulations show priority displacement and measured wave duration without changing records or claims', async t => {
  const project = await targetPlan(t);
  const { waveScenario, compareWaves, placement } = await import('../src/components/roadmap/reader/waveScenario.js');
  const { claimStart } = await import('../lib/roadmap-launch-receipts.js');
  claimStart(project.root, { request: 'held-test', unit: 'API-A', feature: 'API-1', workspace: 'test-waves', digest: 'test' });
  const { ctx, graph } = project.read();
  const before = project.state();
  const preview = options => waveScenario(ctx, { graph, workers: 2, ...options });
  const wide = preview();
  const one = preview({ workers: 1 });
  const restricted = preview({ machine: 1 });
  assert.equal(wide.revision, graph.revision);
  assert.deepEqual(wide.timing, { total: 60, longest: 40, elapsed: 40, missing: 0 });
  assert.equal(one.timing.elapsed, 60);
  assert.equal(restricted.timing.elapsed, 60);
  assert.equal(placement(one, one.waves[2].items[0]).delays[0].limit, 'worker');
  const delayed = placement(restricted, restricted.waves[2].items[0]);
  assert.deepEqual(delayed.after, ['BASE-1']);
  assert.deepEqual(delayed.delays, [{ wave: 2, limit: 'machine', winners: ['APP-1'], shared: [], preference: 'priority' }]);
  const changes = compareWaves(wide, one);
  assert.deepEqual(changes.moved.map(change => change.id), ['API-1', 'SHIP-1']);
  assert.equal(changes.same, 2);
  assert.equal(preview({ workers: 8 }).width, 8, 'Simulation has no default launcher cap');
  assert.deepEqual(preview().timing, wide.timing);
  assert.deepEqual(project.state(), before);
  project.change('BASE-1', { remainingMinutes: 30 });
  assert.throws(() => waveScenario(project.read().ctx, { graph, workers: 3 }), /source changed/i);
});

test('resource conflicts, missing effort and release holds change the forecast without inventing dependencies', async t => {
  const project = await targetPlan(t);
  const { waveScenario, placement } = await import('../src/components/roadmap/reader/waveScenario.js');
  const shared = { people: ['Alex'], files: ['shared.js'] };
  project.change('APP-1', shared);
  project.change('API-1', shared);
  const preview = () => {
    const { ctx, graph } = project.read();
    return waveScenario(ctx, { graph, workers: 4 });
  };
  const view = preview();
  assert.equal(view.path.edges.length, 4);
  assert.equal(view.timing.elapsed, 60);
  const delay = placement(view, view.waves[2].items[0]).delays[0];
  assert.deepEqual(delay.winners, ['APP-1']);
  assert.equal(delay.limit, null);
  assert.ok(delay.shared.includes('person alex'));
  assert.ok(delay.shared.some(name => name.endsWith('/shared.js')));
  project.change('API-1', { remainingMinutes: undefined });
  assert.ok(preview().problems.some(p => p.kind === 'invalid'), 'A factors record with only a version needs review');
  project.change('API-1', {}, { planningFactors: undefined });
  assert.deepEqual(preview().timing, { total: null, longest: null, elapsed: null, missing: 1 });
  project.change('API-1', { release: 'hold' });
  const held = preview();
  assert.deepEqual(held.holds.map(h => h.row.id), ['API-1', 'SHIP-1']);
  assert.equal(held.timing.elapsed, null);
  assert.deepEqual(held.waves.flatMap(w => w.items.map(i => i.row.id)), ['BASE-1', 'APP-1']);
  project.change('API-1', {}, { depends_on: ['MISSING-1'] });
  const unavailable = preview();
  assert.equal(unavailable.plan.check[0].id, 'SHIP-1');
  assert.equal(unavailable.timing.elapsed, null);
  assert.ok(unavailable.problems.some(p => p.kind === 'missing'));
});

test('an inferred suggestion changes a wave only after an exact decision and keeps the prior revision intact', async t => {
  const project = await targetPlan(t);
  const { ctx, graph, family } = project.read();
  const { waveScenario, compareWaves, waveReference } = await import('../src/components/roadmap/reader/waveScenario.js');
  const { checkedPlan, reviewBinding } = await import('../lib/roadmap-reader/plan-contract.js');
  const id = code => graph.records.find(record => record.id.work === code).id;
  const edge = { consumer: id('API-1'), prerequisite: id('APP-1'), origin: 'inferred', confidence: 0.9,
    strength: 'hard', disposition: 'proposed', evidence: 'contract.md#required', reason: 'Wait for the view.' };
  const approved = { ...edge, disposition: 'accepted', decision: 'review-1' };
  const before = project.state();
  const preview = g => waveScenario(ctx, { graph: g, workers: 2 });
  const saved = waveReference(preview(graph), ctx);
  const draft = checkedPlan(family, { revision: graph.revision, suggestions: [edge] });
  const decisions = new Map([[approved.decision, reviewBinding(graph, approved)]]);
  const reviewed = checkedPlan(family, { revision: graph.revision, suggestions: [approved], decisions });
  assert.notEqual(saved.revision, draft.revision);
  assert.equal(compareWaves(saved, preview(draft)).same, 4);
  const change = compareWaves(saved, preview(reviewed));
  assert.equal(change.same, 2);
  assert.equal(change.gained.length, 1);
  assert.equal(change.gained[0].from, 'APP-1');
  assert.equal(change.gained[0].to, 'API-1');
  assert.equal(preview(reviewed).path.columns.length, 4);
  assert.equal(saved.timing.elapsed, 40);
  assert.equal(saved.revision, graph.revision);
  assert.equal(JSON.stringify(saved).includes('entries'), false);
  assert.deepEqual(project.state(), before);
});

/** A small shared roadmap, and how many of its records one look at it reads from disk. */
async function sharedRoadmap(t) {
  const root = mkdtempSync(join(tmpdir(), 'kept-reading-')), records = join(root, 'docs/features/app');
  const original = fs.readFileSync, count = { reads: 0, codes: new Set() };
  fs.readFileSync = (file, ...rest) => {
    if (String(file).endsWith('feature.json')) { count.reads++; count.codes.add(String(file).split('/').at(-2)); }
    return original(file, ...rest);
  };
  syncBuiltinESMExports();
  t.after(() => { fs.readFileSync = original; syncBuiltinESMExports(); rmSync(root, { recursive: true, force: true }); });
  const record = (code, description) => {
    mkdirSync(join(records, code), { recursive: true });
    writeFileSync(join(records, code, 'feature.json'), JSON.stringify({ code, description, status: 'PLANNED', level: 'feature', links: [] }));
  };
  mkdirSync(join(root, '.compose'));
  writeFileSync(join(root, '.compose/roadmap-portfolio.json'), JSON.stringify({ version: 1,
    products: [{ id: 'app', root: '.', projects: [{ id: 'app', resources: [{ kind: 'folder', path: '.' }] }] }] }));
  record('APP-1', 'First');
  record('APP-2', 'Second');
  const look = () => {
    count.reads = 0;
    count.codes.clear();
    const { byCode, fault } = enrolledFeatures(root);
    assert.equal(fault, null);
    return { reads: count.reads, codes: [...count.codes].sort(), byCode, said: ['APP-1', 'APP-2', 'APP-3'].map((code) => byCode.get(code)?.description) };
  };
  // Files written less than a second ago are never kept, see SETTLED_MS.
  const settle = async () => { await new Promise((done) => setTimeout(done, 1100)); return look(); };
  return { root, records, record, look, settle, count };
}

test('an unchanged shared roadmap is not read from disk again, and one caller cannot change what the next one gets', async (t) => {
  const { look, settle } = await sharedRoadmap(t);
  const first = await settle();
  assert.ok(first.reads > 0);
  first.byCode.delete('APP-1');
  assert.throws(() => { first.byCode.get('APP-2').status = 'COMPLETE'; }, TypeError);
  const second = look();
  assert.equal(second.reads, 0);
  assert.deepEqual(second.said, ['First', 'Second', undefined]);
});

test('a kept reading ends with an edited, an added and a removed record', async (t) => {
  const { records, record, look, settle } = await sharedRoadmap(t);
  await settle();
  record('APP-1', 'Edited');
  assert.deepEqual(look().said, ['Edited', 'Second', undefined]);
  await settle();
  record('APP-3', 'Added');
  assert.deepEqual(look().said, ['Edited', 'Second', 'Added']);
  await settle();
  rmSync(join(records, 'APP-2'), { recursive: true });
  assert.deepEqual(look().said, ['Edited', undefined, 'Added']);
});

test('a record written twice within a second with the same length shows its second text', async (t) => {
  const { record, look, settle } = await sharedRoadmap(t);
  await settle();
  record('APP-1', 'Text A');
  assert.equal(look().said[0], 'Text A');
  record('APP-1', 'Text B');
  assert.equal(look().said[0], 'Text B');
  assert.ok(look().reads > 0, 'a record this fresh is read again, also where the file system keeps coarse times');
});

test('a stamp that cannot be read is said once per look, and the roadmap is read in full', async (t) => {
  const { root, look, settle } = await sharedRoadmap(t);
  await settle();
  symlinkSync('compose.json', join(root, '.compose/compose.json')); // leads to itself
  const warn = t.mock.method(console, 'warn', () => {});
  const seen = look();
  assert.ok(seen.reads > 0);
  assert.deepEqual(seen.said, ['First', 'Second', undefined]);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /WARNING: the last reading of the enrolled roadmap could not be reused.*ELOOP/);
});

test('after an edit only that record is read, and once it is a second old it is kept again', async (t) => {
  const { record, look, settle } = await sharedRoadmap(t);
  await settle();
  record('APP-1', 'Edited');
  for (const seen of [look(), look(), await settle()]) {
    assert.deepEqual(seen.codes, ['APP-1'], 'a fresh record is read each time, the other one never');
    assert.deepEqual(seen.said, ['Edited', 'Second', undefined]);
  }
  assert.deepEqual(look().codes, []);
});

test('a second write of the same length within a second shows, and only that record is read', async (t) => {
  const { record, look, settle } = await sharedRoadmap(t);
  await settle();
  for (const text of ['Text A', 'Text B']) {
    record('APP-1', text);
    const seen = look();
    assert.deepEqual([seen.said[0], seen.codes], [text, ['APP-1']]);
  }
});

test('an added record is the only one read, and a removed one is gone without reading the others', async (t) => {
  const { records, record, look, settle } = await sharedRoadmap(t);
  await settle();
  record('APP-3', 'Added');
  const added = look();
  assert.deepEqual([added.said, added.codes], [['First', 'Second', 'Added'], ['APP-3']]);
  await settle();
  rmSync(join(records, 'APP-2'), { recursive: true });
  const removed = look();
  assert.deepEqual([removed.said, removed.codes], [['First', undefined, 'Added'], []]);
});

test('a changed plan has its own record read again, and no other', async (t) => {
  const { records, look, settle } = await sharedRoadmap(t);
  await settle();
  writeFileSync(join(records, 'APP-2', 'plan.md'), '# Plan');
  assert.deepEqual(look().codes, ['APP-2']);
});

test('the reading a write decides on takes every record from disk', async (t) => {
  const { root, look, settle, count } = await sharedRoadmap(t);
  await settle();
  assert.deepEqual(look().codes, []);
  const { plans } = readPortfolio(root);
  assert.deepEqual([...count.codes].sort(), ['APP-1', 'APP-2']);
  assert.equal(Object.isFrozen(plans[0].items[0]), false);
});
