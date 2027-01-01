import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { membership, projectsForPath, buildReadiness } from '../lib/roadmap-portfolio.js';
import { portfolioIndex } from '../lib/roadmap-model.js';
import { previewImport, checkPreview } from '../lib/roadmap-import.js';
import { exportRelationships } from '../lib/roadmap-reader/relationships.js';
import { checkBuildStart, planBuildAll, openPrerequisites } from '../lib/build-all-plan.js';
import { activityCatalog, capture } from '../lib/roadmap-reader/snapshot.js';
import { activityScope } from '../server/activity-replay.js';
import { attachReader } from '../server/roadmap-reader.js';
import { depsOf } from '../lib/initiative-paths.js';
import { catalog, dependencyPlan } from '../src/components/roadmap/reader/model.js';

const item = (code, fields = {}) => ({
  code,
  description: code,
  status: 'PLANNED',
  level: 'feature',
  links: [],
  ...fields,
});
const dep = (to_project, to_code, strength = 'hard') => ({ kind: 'depends_on', to_project, to_code, strength });
const plan = (project, ...items) => ({ workspace: 'sample', project, items });
const requirement = { product: 'engine', kind: 'package', name: 'engine-sdk', stage: 'test', constraint: '>=2.0.0' };
const config = {
  version: 1,
  products: [
    {
      id: 'app',
      root: 'app',
      uses: ['engine'],
      projects: [
        {
          id: 'ui',
          resources: [
            { kind: 'repo', path: 'web' },
            { kind: 'file', path: 'shared/readme.md' },
          ],
        },
        { id: 'api', resources: [{ kind: 'folder', path: 'shared' }] },
      ],
    },
    { id: 'engine', root: 'engine' },
  ],
};
const plans = () => [
  plan(
    'ui',
    item('SHIP-1', {
      links: [dep('engine', 'BASE-1'), dep('api', 'BASE-1', 'soft')],
      build_requirements: [requirement],
    }),
  ),
  plan('api', item('BASE-1', { description: 'Local API', links: [dep('ui', 'SHIP-1')] })),
  plan('engine', item('BASE-1', { description: 'Engine API', aliases: ['BASE-1a'] })),
];

function workspace(t) {
  const parent = mkdtempSync(join(tmpdir(), 'compose-portfolio-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const root = join(parent, 'sample');
  const write = (name, data) => {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  };
  write('.compose/roadmap-portfolio.json', config);
  write('app/shared/readme.md', 'shared');
  write('app/web/.git/HEAD', 'ref: refs/heads/main');
  for (const { project, items } of plans()) {
    const dir = project === 'engine' ? 'engine/docs/features' : 'app/docs/features/' + project;
    for (const record of items) write(dir + '/' + record.code + '/feature.json', record);
  }
  return { root, write };
}

test('one workspace cut serves qualified evidence, hard paths, advisory links and separate execution requirements', async (t) => {
  const { root, write } = workspace(t);
  const app = express();
  app.use((req, res, next) => {
    req.workspace = { root, id: 'sample' };
    next();
  });
  attachReader(app);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const get = (suffix = '', id = 'sample') =>
    fetch('http://127.0.0.1:' + server.address().port + '/api/roadmap/reader' + suffix, {
      headers: { 'X-Compose-Workspace-Id': id },
    });
  const data = await (await get()).json();
  assert.equal(data.project, null);
  assert.equal(data.portfolio.products.length, 2);
  assert.equal(data.blocks.length, 3);
  const index = catalog(data.features);
  assert.equal(index.resolve('api:BASE-1').source.file, 'app/docs/features/api/BASE-1/feature.json');
  assert.equal(index.resolve('engine:BASE-1a').title, 'Engine API');
  assert.equal(index.resolve('BASE-1'), undefined);
  assert.ok(index.ambiguous.has('BASE-1'));
  assert.equal(index.resolve('BASE-1a').id, 'engine:BASE-1');
  assert.equal(index.resolve('SHIP-1').id, 'ui:SHIP-1');
  assert.deepEqual(index.byId.get('ui:SHIP-1').depends_on, ['engine:BASE-1']);
  assert.deepEqual(dependencyPlan(index, 'api:BASE-1').ids, ['engine:BASE-1', 'ui:SHIP-1', 'api:BASE-1']);
  assert.deepEqual(index.next.get('api:BASE-1'), []);
  const evidence = '/file?cut=' + data.cut + '&id=api%3ABASE-1&name=feature.json';
  assert.equal(JSON.parse((await (await get(evidence)).json()).text).description, 'Local API');
  assert.equal((await get(evidence, 'other')).status, 409);
  const download = await (await get('/export?cut=' + data.cut)).json();
  assert.equal(download.dependencies.length, 2);
  assert.deepEqual(download.suggestions, [{ from: 'api:BASE-1', to: 'ui:SHIP-1' }]);
  assert.deepEqual(download.build_requirements, [{ item: 'ui:SHIP-1', ...requirement }]);
  assert.deepEqual(download.portfolio, data.portfolio);
  write('app/docs/features/api/BASE-1/feature.json', item('BASE-1'));
  assert.equal((await get(evidence)).status, 409);
  assert.notEqual((await (await get()).json()).revision, data.revision);
});

test('membership includes recursive roots, exact files and shared paths, independently of item identity', () => {
  const registry = membership(config);
  assert.deepEqual(projectsForPath(registry, 'engine', 'any/path'), ['engine']);
  assert.deepEqual(projectsForPath(registry, 'app', 'web/src/main.jsx'), ['ui']);
  assert.deepEqual(projectsForPath(registry, 'app', 'web2/main.jsx'), []);
  assert.deepEqual(projectsForPath(registry, 'app', 'shared/readme.md'), ['ui', 'api']);
  assert.deepEqual(projectsForPath(registry, 'app', 'shared/readme.md.bak'), ['api']);
  const index = portfolioIndex('sample', config, plans());
  assert.deepEqual(index.unlocks('engine:BASE-1a'), ['ui:SHIP-1']);
  assert.deepEqual(index.suggestions('ui:SHIP-1'), ['api:BASE-1']);
  assert.deepEqual(depsOf(plans()[0].items[0]), []);
});

test('a technical constraint needs a fresh, unambiguous result for the same native check and stage', () => {
  const row = plans()[0].items[0];
  const pass = { ...requirement, fresh: true, result: 'pass' };
  for (const evidence of [
    [],
    [pass, pass],
    [{ ...pass, fresh: false }],
    [{ ...pass, result: 'fail' }],
    [{ ...pass, stage: 'build' }],
    [{ ...pass, constraint: '>=1' }],
    [{ ...pass, product: 'app' }],
  ])
    assert.equal(buildReadiness(row, 'test', evidence).ready, false);
  assert.equal(buildReadiness(row, 'test', [pass]).ready, true);
  assert.equal(buildReadiness(row, 'build').checks.length, 0);
});

test('reject cycles, ambiguous scopes, undeclared targets, invalid kinds and incompatible build bindings', () => {
  for (const edit of [
    (p) => p.pop(),
    (p) => (p[1].workspace = 'foreign'),
    (p) => (p[1].project = 'ui'),
    (p) => p[2].items[0].links.push(dep('ui', 'SHIP-1')),
    (p) => (p[0].items[0].links[0].to_project = 'missing'),
    (p) => (p[0].items[0].links[0].strength = 'sometimes'),
    (p) => (p[0].items[0].links[0].kind = 'related'),
    (p) => p[0].items[0].links.push(dep('engine', 'BASE-1', 'soft')),
    (p) => (p[0].items[0].build_requirements[0].project = 'api'),
    (p) => (p[0].items[0].build_requirements[0].constraint = ''),
  ]) {
    const invalid = structuredClone(plans());
    edit(invalid);
    assert.throws(() => portfolioIndex('sample', config, invalid));
  }
  for (const edit of [
    (products) => products[0].uses.push('other'),
    (products) => (products[0].projects[0].id = 'ENGINE'),
    (products) => (products[1].id = 'App'),
    (products) => (products[0].root = '/tmp'),
    (products) => (products[0].projects[0].resources[0].path = 'x/../outside'),
    (products) => (products[0].projects[0].records = '../records'),
  ]) {
    const invalid = structuredClone(config);
    edit(invalid.products);
    assert.throws(() => membership(invalid));
  }
});

test('workspace and project locations do not follow symlinks or share record directories', (t) => {
  const { root, write } = workspace(t);
  const invalid = structuredClone(config);
  invalid.products[0].projects[1].records = 'docs/features/ui';
  write('.compose/roadmap-portfolio.json', invalid);
  assert.throws(() => capture(root), /Shared record directory/);
  write('.compose/roadmap-portfolio.json', config);
  rmSync(join(root, 'app/web'), { recursive: true });
  symlinkSync(dirname(root), join(root, 'app/web'));
  assert.throws(() => capture(root), /Invalid resource location/);
});

test('a listed product without a roadmap folder is named on the pages, keeps the others and still refuses a start', async (t) => {
  const { root, write } = workspace(t);
  const listed = structuredClone(config);
  listed.products.push({ id: 'forge', name: 'Forge', root: 'forge' });
  const whole = capture(root, { showAbsent: true }).data;
  assert.equal(whole.revision, capture(root).data.revision, 'with every folder there, both reads are the same plan');
  assert.deepEqual(whole.skipped, []);
  write('.compose/roadmap-portfolio.json', listed);
  for (const folder of [null, 'forge', 'forge/docs']) {
    if (folder) mkdirSync(join(root, folder));
    assert.throws(() => capture(root), { code: 'ENOENT' });
    const { data, recordVersions } = capture(root, { showAbsent: true });
    assert.deepEqual(data.features.map((row) => row.id).sort(), ['api:BASE-1', 'engine:BASE-1', 'ui:SHIP-1']);
    assert.equal(data.portfolio.projects.find((p) => p.id === 'forge').absent, true);
    assert.equal(data.portfolio.projects.some((p) => p.id !== 'forge' && p.absent), false);
    assert.deepEqual(data.skipped.map((row) => row.id), ['forge']);
    assert.match(data.skipped[0].reason, /listed, but its roadmap folder does not exist/);
    assert.ok([...recordVersions].some(([file, stamp]) => stamp === null && file.includes('forge')), 'the folder that appears ends the reading');
  }
  mkdirSync(join(root, 'forge/docs/features'));
  assert.equal(capture(root, { showAbsent: true }).data.portfolio.projects.some((p) => p.absent), false);
  rmSync(join(root, 'forge'), { recursive: true });
  symlinkSync(join(root, 'nowhere'), join(root, 'forge'));
  assert.throws(() => capture(root, { showAbsent: true }), 'a broken link is unreadable, not absent');
});

test('work that needs an item of the absent product is held, independent work is not', (t) => {
  const { root } = workspace(t);
  rmSync(join(root, 'engine'), { recursive: true });
  const rows = capture(root, { showAbsent: true }).data.features;
  const row = (id) => rows.find((r) => r.id === id);
  assert.ok(row('ui:SHIP-1').linkFaults?.length, 'its prerequisite is in the folder that is not there');
  assert.equal(row('api:BASE-1').linkFaults, undefined);
});

test('a migration preview pins the source project, destination, resource membership and other plans', (t) => {
  const { root, write } = workspace(t);
  const [ui, api, engine] = plans();
  const destination = { config, peers: [api, engine], sourceProject: 'sample' };
  assert.throws(() => previewImport(ui, capture(root).data, new Map(), destination), /Wrong import scope/);
  rmSync(join(root, '.compose/roadmap-portfolio.json'));
  write('.compose/compose.json', { paths: { roadmap: 'docs/ROADMAP.md' }, roadmap: { narrative: true } });
  write('docs/ROADMAP.md', '### ADD-1 — Addition\n**Status:** PLANNED\n');
  const source = capture(root).data;
  const choices = new Map([['ADD-1', item('ADD-1')]]);
  const preview = previewImport(ui, source, choices, destination);
  assert.equal(preview.sourceProject, 'sample');
  assert.equal(preview.project, 'ui');
  assert.equal(preview.changes.length, 1);
  assert.equal(checkPreview(ui, source, preview, destination), true);
  const changed = structuredClone(destination);
  changed.config.products[0].root = 'moved';
  assert.throws(() => checkPreview(ui, source, preview, changed), /changed/);
  const edited = structuredClone(destination);
  edited.peers[0].items[0].status = 'COMPLETE';
  assert.throws(() => checkPreview(ui, source, preview, edited), /changed/);
  assert.throws(() => previewImport(ui, source, choices, { ...destination, sourceProject: 'other' }), /scope/);
  choices.get('ADD-1').links.push(dep('engine', 'BASE-1'));
  assert.throws(() => previewImport(ui, source, choices, destination), /Unverified/);
});

test('execution assignments are many-to-many and independent of roadmap order and identity', (t) => {
  const { root, write } = workspace(t);
  const assignments = [
    { project: 'ui', code: 'SHIP-1', workstream: 'delivery', lane: 'shared', work: 'JOB-1' },
    { project: 'engine', code: 'BASE-1', workstream: 'delivery', lane: 'shared', work: 'JOB-1' },
    { project: 'ui', code: 'SHIP-1', workstream: 'quality', lane: 'review', work: 'JOB-2' },
  ];
  const execution = {
    workstreams: [{ id: 'delivery' }, { id: 'quality' }],
    lanes: [{ id: 'shared' }, { id: 'review' }],
    assignments,
  };
  const manifest = { ...config, execution };
  const index = portfolioIndex('sample', manifest, plans());
  assert.equal(index.execution.forItem('ui:SHIP-1').length, 2);
  assert.equal(index.execution.forItem('api:BASE-1').length, 0);
  for (const group of [
    index.execution.forLane('shared'),
    index.execution.forWork('JOB-1'),
    index.execution.forStream('delivery'),
  ])
    assert.deepEqual(
      group.map((a) => a.project),
      ['ui', 'engine'],
    );
  write('.compose/roadmap-portfolio.json', manifest);
  const before = capture(root).data;
  assert.deepEqual(before.execution, execution);
  assert.deepEqual(exportRelationships(before).execution, execution);
  assignments[0].lane = 'review';
  write('.compose/roadmap-portfolio.json', manifest);
  const after = capture(root).data;
  assert.notEqual(before.revision, after.revision);
  assert.deepEqual(before.features, after.features);
  for (const invalid of [
    { lane: 'unknown' },
    { project: 'api' },
    { workstream: 'unknown' },
    { code: 'BASE-1a', project: 'engine' },
  ]) {
    const bad = structuredClone(manifest);
    Object.assign(bad.execution.assignments[0], invalid);
    assert.throws(() => portfolioIndex('sample', bad, plans()));
  }
});

test('inventory preserves same-code homes and reports broken resources independently', async (t) => {
  const { inventory } = await import('../lib/roadmap-inventory.js');
  const { root } = workspace(t);
  const data = inventory(root, config);
  assert.deepEqual(data.faults, []);
  assert.deepEqual(data.collisions, [{ code: 'BASE-1', projects: ['api', 'engine'] }]);
  assert.equal(data.projects.find((p) => p.project === 'ui').resources[0].git, true);
  rmSync(join(root, 'app/shared/readme.md'));
  const partial = inventory(root, config);
  assert.equal(partial.faults[0].project, 'ui');
  assert.deepEqual(
    partial.projects.map((p) => p.records),
    data.projects.map((p) => p.records),
  );
});

test('Build all keeps repeated codes qualified and only a verified prerequisite releases its dependent', t => {
  const { root: cwd, write } = workspace(t);
  write('.compose/compose.json', { version: 2 });
  const pending = planBuildAll({ cwd });
  assert.deepEqual(pending.held.get('SHIP-1').waitsFor, ['engine:BASE-1']);
  assert.deepEqual(pending.dag.find(node => node.code === 'api:BASE-1').deps, ['SHIP-1']);
  assert.match(checkBuildStart({ cwd, code: 'BASE-1' }).error, /More than one project/);
  assert.match(openPrerequisites({ cwd, code: 'api:BASE-1' }), /owning project/);
  write('engine/docs/features/BASE-1/feature.json', item('BASE-1', { status: 'COMPLETE' }));
  const preview = planBuildAll({ cwd });
  assert.deepEqual(preview.order.map(row => row.code), ['SHIP-1']);
  assert.match(preview.held.get('api:BASE-1').why, /owning project/);
});

test('Build all pins a completed portfolio prerequisite to its own project and record', t => {
  const { root: cwd, write } = workspace(t);
  const close = description => write('engine/docs/features/BASE-1/feature.json', item('BASE-1', { status: 'COMPLETE', description }));
  close('Approved engine');
  const [{ code, sourceRevision }] = planBuildAll({ cwd }).order;
  assert.equal(code, 'SHIP-1');
  const check = () => openPrerequisites({ cwd, code, requireOpen: true, sourceRevision });
  assert.equal(check(), null);
  write('app/docs/features/api/BASE-1/feature.json', item('BASE-1', { status: 'PARKED' }));
  assert.equal(check(), null, 'a same-code item in a different project cannot change the hard prerequisite');
  close('Different engine');
  assert.match(check(), /changed.*review/i);
});

test('Replay keeps exact declared ownership without reading the document set as activity', t => {
  const { root, write } = workspace(t);
  write('app/docs/features/ui/SHIP-1/plan.md', 'Original plan');
  const full = capture(root).data;
  const narrow = activityCatalog(root);
  const identity = data => {
    const { cut, revision, ...scope } = activityScope(data);
    return scope;
  };
  assert.deepEqual(identity(narrow), identity(full));
  assert.ok(full.features.find(f => f.code === 'SHIP-1').files['plan.md']);
  assert.deepEqual(Object.keys(narrow.features.find(f => f.code === 'SHIP-1').files), ['feature.json']);
  const saved = narrow.revision;
  write('app/docs/features/ui/SHIP-1/plan.md', 'Revised plan');
  assert.equal(activityCatalog(root).revision, saved);
  assert.notEqual(capture(root).data.revision, full.revision);
  write('app/docs/features/ui/SHIP-1/feature.json', item('OTHER-1'));
  assert.throws(() => activityCatalog(root), /Record folder mismatch/);
});
