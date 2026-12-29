// Canonical project files, local HTTP and read-only previews. No launch route is mounted.
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import express from 'express';
import { attachReader } from '../server/roadmap-reader.js';
import { bindRoadmaps, composedRoadmaps } from '../lib/roadmap-reader/composition.js';
import { planBuildAll, checkBuildStart } from '../lib/build-all-plan.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { projectRoadmap } from '../lib/roadmap-reader/relationships.js';
import { combinedIndex, shortlistPlan, workKey } from '../src/components/roadmap/reader/shortlist.js';
import { catalog } from '../src/components/roadmap/reader/model.js';
import { wavePlan } from '../src/components/roadmap/reader/waves.js';
import { ownerGroups } from '../src/components/roadmap/reader/ownerPlan.js';

const key = code => workKey('suite', code);
const put = (path, data) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data));
};
const tree = root => readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(item => item.isFile()).map(item => join(item.parentPath, item.name)).sort().map(file => [file, readFileSync(file)]);

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_selection_')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = id => join(base, 'checkout-' + id);
  function workspace(id, rows) {
    const root = dir(id);
    put(join(root, '.compose/compose.json'), { workspaceId: id, paths: { roadmap: 'ROADMAP.md' } });
    put(join(root, 'ROADMAP.md'), ['| # | Feature | Description | Status |', '|---|---|---|---|',
      ...rows.map(([code, status], i) => '| ' + (i + 1) + ' | ' + code + ' | Task | ' + status + ' |')].join('\n'));
    for (const [code, status, needs] of rows)
      put(join(root, 'docs/features', code, 'feature.json'), { code, status, description: code, depends_on: needs ?? [] });
    return root;
  }
  const cwd = workspace('suite', [['SHIP-1', 'PLANNED', ['BASE-1']], ['TEST-1', 'PLANNED', ['desk:BASE-1']],
    ['FREE-1', 'PLANNED'], ['BASE-1', 'COMPLETE']]);
  const desk = workspace('desk', [['BASE-1', 'BLOCKED']]);
  const address = new Map([['desk', desk]]);
  const members = (workspaces, local = false) => put(join(cwd, '.compose/roadmap.json'), {
    workspaces, integrationItems: ['SHIP-1', 'TEST-1', 'FREE-1', ...(local ? ['BASE-1'] : [])],
  });
  const resolveWorkspace = id => address.has(id) ? { root: address.get(id) } : null;
  const read = () => composedRoadmaps(bindRoadmaps(cwd, resolveWorkspace));
  return { base, cwd, desk, dir, workspace, address, members, resolveWorkspace, read };
}

async function reader(t, root, resolveKnownWorkspace) {
  const app = express();
  app.use((req, _, next) => { req.workspace = { id: 'suite', root }; next(); });
  attachReader(app, { resolveKnownWorkspace });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const get = async (path, expected = 200) => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/roadmap/reader' + path,
      { headers: { 'X-Compose-Workspace-Id': 'suite' } });
    assert.equal(res.status, expected);
    if (expected === 200) return res.json();
  };
  const data = await get('');
  return { data, get, read: () => get('/composition?cut=' + data.cut) };
}

test('a combined shortlist keeps the local namesake and the qualified child separate, including offline', async t => {
  const { base, cwd, desk, members, address, resolveWorkspace } = fixture(t);
  members([{ id: 'desk', links: ['desk:BASE-1'] }], true);
  const before = tree(base);
  const { read } = await reader(t, cwd, resolveWorkspace);
  for (const online of [true, false, true]) {
    if (online) address.set('desk', desk);
    else address.delete('desk');
    const family = await read();
    assert.doesNotMatch(JSON.stringify(family), /test_compose_selection/);
    const index = combinedIndex(family);
    const picks = ['SHIP-1', 'TEST-1', 'FREE-1'].map(key);
    const { waves, holds } = shortlistPlan(index, picks, 2);
    assert.deepEqual(index.byId.get(key('SHIP-1')).depends_on, [key('BASE-1')]);
    assert.deepEqual(index.byId.get(key('TEST-1')).depends_on, [workKey('desk', 'BASE-1')]);
    assert.deepEqual(waves.flatMap(w => w.items.map(item => item.row.localId)).sort(), ['FREE-1', 'SHIP-1']);
    assert.match(holds.get(key('TEST-1')), online ? /desk.*blocked/i : /desk.*missing/i);
    assert.deepEqual(ownerGroups(family, index, picks, holds).map(g => g.ids), [['SHIP-1', 'FREE-1']]);
    assert.deepEqual(planBuildAll({ cwd, resolveWorkspace }).order.map(row => row.code).sort(), ['FREE-1', 'SHIP-1']);
  }
  assert.deepEqual(tree(base), before);
});

test('qualified short aliases never choose one of two owners or a different project', t => {
  const { cwd, workspace, members, address, resolveWorkspace, read } = fixture(t);
  address.set('other', workspace('other', [['BASE-1', 'COMPLETE']]));
  members([{ id: 'other', links: ['other:BASE-1'] }, { id: 'desk', links: ['desk:BASE-1'] }]);
  const inspect = () => shortlistPlan(combinedIndex(read()), ['SHIP-1', 'TEST-1', 'FREE-1'].map(key), 2);
  const result = inspect();
  assert.match(result.holds.get(key('SHIP-1')), /ambiguous|more than one/i);
  assert.match(result.holds.get(key('TEST-1')), /desk.*blocked/i);
  assert.equal(checkBuildStart({ cwd, code: 'SHIP-1', resolveWorkspace }).ok, false);
  members([{ id: 'other', links: ['desk:BASE-1'] }]);
  assert.equal(read().workspaces[0].links[0].status, null);
  assert.ok(inspect().holds.has(key('TEST-1')));
  assert.equal(checkBuildStart({ cwd, code: 'TEST-1', resolveWorkspace }).ok, false);
});

test('a parent copy cannot certify one of two child projects as complete in a single reading', async t => {
  const { cwd, workspace, members, address, resolveWorkspace } = fixture(t);
  address.set('other', workspace('other', [['BASE-1', 'COMPLETE']]));
  members([{ id: 'other', links: ['other:BASE-1'] }, { id: 'desk', links: ['desk:BASE-1'] }]);
  const { data } = await reader(t, cwd, resolveWorkspace);
  const copy = data.features.find(row => row.id === 'BASE-1');
  assert.equal(copy.ownerSays?.status, 'UNCONFIRMED');
  assert.match(copy.ownerSays.reason, /more than one/i);
  const single = wavePlan({ data, index: catalog(data.features), observations: { rows: [] },
    route: { selection: 'shortlist', width: 2, ownerIds: new Set(['SHIP-1', 'FREE-1']) } });
  assert.deepEqual(single.waves.flatMap(w => w.items.map(i => i.row.id)), ['FREE-1']);
});

test('a declared but missing integration cannot be satisfied by a matching child alias', t => {
  const { cwd, workspace, members, resolveWorkspace, read } = fixture(t);
  workspace('suite', [['SHIP-1', 'PLANNED', ['BASE-1']], ['FREE-1', 'PLANNED']]);
  rmSync(join(cwd, 'docs/features/BASE-1'), { recursive: true });
  workspace('desk', [['BASE-1', 'COMPLETE']]);
  members([{ id: 'desk', links: ['desk:BASE-1'] }], true);
  const plan = shortlistPlan(combinedIndex(read()), ['SHIP-1', 'FREE-1'].map(key), 2);
  assert.match(plan.holds.get(key('SHIP-1')), /suite.*BASE-1.*missing/i);
  assert.deepEqual(plan.waves.flatMap(w => w.items.map(i => i.row.localId)), ['FREE-1']);
  assert.equal(checkBuildStart({ cwd, code: 'SHIP-1', resolveWorkspace }).ok, false);
});

test('a substituted physical checkout invalidates a private selection even with identical records', t => {
  const { desk, dir, address, members, read } = fixture(t);
  members([{ id: 'desk', links: ['BASE-1'] }]);
  const original = read();
  const next = dir('other');
  cpSync(desk, next, { recursive: true });
  assert.equal(read().revision, original.revision);
  address.set('desk', next);
  const changed = read();
  assert.equal(changed.workspaces[1].revision, original.workspaces[1].revision);
  assert.notEqual(changed.revision, original.revision);
  assert.notEqual(changed.workspaces[1].sourceRevision, original.workspaces[1].sourceRevision);
  assert.equal(changed.workspaces[0].sourceRevision, original.workspaces[0].sourceRevision);
  assert.doesNotMatch(JSON.stringify(changed), /test_compose_selection/);
  address.set('desk', desk);
  assert.equal(read().revision, original.revision);
});

// Two projects share one repository. A third project in another product can use the same name independently.
function portfolio(t) {
  const sample = fixture(t);
  const { desk, members } = sample;
  const projects = ['ui', 'api'].map(id => ({ id, resources: [{ kind: 'folder', path: 'shared' }] }));
  put(join(desk, '.compose/roadmap-portfolio.json'), { version: 1, products: [
    { id: 'app', root: 'app', projects, uses: ['engine'] }, { id: 'engine', root: 'engine' },
  ] });
  mkdirSync(join(desk, 'app/shared'), { recursive: true });
  const row = (project, code, status, links = []) => put(join(desk, project === 'engine' ? 'engine/docs/features'
    : 'app/docs/features/' + project, code, 'feature.json'), {
      code, description: code, status, level: 'feature', repositories: ['shared'], links,
    });
  row('ui', 'BASE-1', 'PLANNED');
  row('api', 'BASE-1', 'COMPLETE');
  row('api', 'NEXT-1', 'PLANNED', [{ kind: 'depends_on', to_project: 'engine', to_code: 'SHIP-1', strength: 'soft' }]);
  row('engine', 'SHIP-1', 'PLANNED');
  members([{ id: 'desk', links: ['ui:BASE-1', 'api:BASE-1'] }]);
  return sample;
}

test('a repeated child code within a workspace needs a project for selection and individual starts', t => {
  const { cwd, read, resolveWorkspace } = portfolio(t);
  const plan = shortlistPlan(combinedIndex(read()), [key('SHIP-1')], 3);
  assert.match(plan.holds.get(key('SHIP-1')), /ambiguous|more than one/i);
  assert.equal(checkBuildStart({ cwd, resolveWorkspace, code: 'SHIP-1' }).ok, false);
  const hold = planBuildAll({ cwd, resolveWorkspace }).held.get('SHIP-1');
  assert.deepEqual(hold.waitsFor, ['BASE-1']);
  assert.match(hold.why, /more than one/i);
});

test('shared repository constraints survive the combined read without adding prerequisites', t => {
  const { base, desk, read } = portfolio(t);
  const before = tree(base);
  const ids = ['ui:BASE-1', 'api:NEXT-1', 'engine:SHIP-1'];
  const data = projectRoadmap(capture(desk).data);
  const local = wavePlan({ data, index: catalog(data.features), observations: { rows: [] },
    route: { selection: 'shortlist', width: 3, ownerIds: new Set(ids) } });
  const family = read();
  const index = combinedIndex(family);
  const combined = shortlistPlan(index, ids.map(id => workKey('desk', id)), 3);
  const shape = view => view.waves.map(w => w.items.map(i => i.row.localId ?? i.row.id));
  assert.deepEqual(shape(local), [['api:NEXT-1', 'engine:SHIP-1'], ['ui:BASE-1']]);
  assert.deepEqual(shape(combined), shape(local));
  assert.equal(local.path.edges.length, 0);
  assert.equal(combined.path.edges.length, 0);
  assert.match(combined.waves[1].items[0].conflicts.join(), /repo .*app\/shared/);
  assert.deepEqual(tree(base), before);
});

test('the declared plan contract identifies each owner, preserves unresolved paths and reports a stale source', async t => {
  const { declaredPlan } = await import('../lib/roadmap-reader/plan-projection.js');
  const { default: Ajv } = await import('ajv');
  const { default: formats } = await import('ajv-formats');
  const schema = file => JSON.parse(readFileSync(new URL('../docs/features/' + file, import.meta.url), 'utf8'));
  const ajv = new Ajv({ strict: true, ownProperties: true });
  formats(ajv);
  ajv.addSchema(schema('COMP-WORK-CONTROL-1/assignment-contract.json'));
  const check = ajv.compile(schema('COMP-V21-GRAPH/plan-contract.json'));
  const { base, desk, workspace, address, members, read } = portfolio(t);
  const inspect = previous => {
    const family = read();
    const plan = declaredPlan(family, previous);
    assert.ok(check(plan), ajv.errorsText(check.errors));
    assert.equal(plan.revision, family.revision);
    assert.doesNotMatch(JSON.stringify(plan), /test_compose_selection/);
    return plan;
  };
  const work = (workspace, project, work) => ({ workspace, project, work });
  const parent = work('suite', 'suite', 'SHIP-1');
  const child = work('desk', 'api', 'BASE-1');
  const unbound = inspect();
  assert.deepEqual(unbound.records.filter(r => r.id.work === 'BASE-1').map(r => r.id.project).sort(), ['api', 'ui']);
  assert.deepEqual(unbound.problems.find(p => p.kind === 'ambiguous').path, [parent]);
  assert.equal(unbound.edges.length, 0, 'No binding edge for an ambiguous, missing or advisory link');
  members([{ id: 'desk', links: ['api:BASE-1'] }]);
  const before = tree(base);
  const confirmed = inspect();
  assert.deepEqual(confirmed.edges.map(e => [e.consumer, e.prerequisite, e.strength, e.disposition]),
    [[parent, child, 'hard', 'accepted']]);
  assert.deepEqual(confirmed.problems.map(p => p.kind), ['missing']);
  const inputs = confirmed.records.filter(r => r.id.workspace === 'desk');
  assert.ok(inputs.every(r => r.sourceRevision && r.product === (r.id.project === 'engine' ? 'engine' : 'app')));
  address.delete('desk');
  const reviewed = { revision: confirmed.revision, id: parent };
  const unavailable = inspect(reviewed);
  assert.deepEqual(unavailable.problems.find(p => p.kind === 'unavailable' && p.path[0].work === 'SHIP-1').path, [parent, child]);
  assert.deepEqual(unavailable.problems.find(p => p.kind === 'stale').path, [parent]);
  assert.equal(unavailable.edges.length, 0);
  address.set('desk', desk);
  assert.deepEqual(inspect(reviewed), confirmed);
  assert.deepEqual(tree(base), before);

  workspace('suite', [['SHIP-1', 'PLANNED', ['TEST-1']], ['TEST-1', 'PLANNED', ['SHIP-1']], ['FREE-1', 'PLANNED']]);
  const cycle = inspect().problems.find(p => p.kind === 'cycle');
  assert.deepEqual(cycle.path.map(id => id.work), ['SHIP-1', 'TEST-1', 'SHIP-1']);
  const result = shortlistPlan(combinedIndex(read()), ['SHIP-1', 'FREE-1'].map(key), 2);
  assert.match(result.holds.get(key('SHIP-1')), /SHIP-1.*TEST-1.*SHIP-1/);
  assert.deepEqual(result.waves[0].items.map(i => i.row.localId), ['FREE-1']);
  workspace('suite', [['SHIP-1', 'PLANNED', ['TEST-1']], ['TEST-1', 'COMPLETE', ['SHIP-1']], ['FREE-1', 'PLANNED']]);
  const history = inspect();
  assert.equal(history.edges.length, 2);
  assert.equal(history.problems.some(p => p.kind === 'cycle'), false, 'Completed proof ends the live path');
});

test('wave ties use numeric identities even when table, picks and diagram sort differently', t => {
  const { desk, workspace, members, read } = fixture(t);
  const ids = ['STEP-10', 'STEP-2', 'STEP-1'];
  workspace('desk', ids.map(id => [id, 'PLANNED']));
  members([{ id: 'desk' }]);
  const data = projectRoadmap(capture(desk, { readOnly: true }).data);
  const single = wavePlan({ data, index: catalog(data.features), observations: { rows: [] },
    route: { selection: 'shortlist', width: 2, ownerIds: new Set(ids) } });
  const combined = shortlistPlan(combinedIndex(read()), ids.map(id => workKey('desk', id)), 2);
  for (const view of [single, combined])
    assert.deepEqual(view.waves.map(wave => wave.items.map(i => i.row.localId ?? i.row.id)), [['STEP-1', 'STEP-2'], ['STEP-10']]);
});

test('a planning cut serves the current declared links only, from one project or several owners', async t => {
  const { base, cwd, members, workspace, resolveWorkspace, address, desk } = fixture(t);
  const { data, get } = await reader(t, cwd, resolveWorkspace);
  const url = '/plan?cut=' + data.cut;
  const before = tree(base);
  const solo = await get(url);
  assert.equal(solo.records.length, 4);
  assert.equal(solo.edges[0].prerequisite.workspace, 'suite');
  assert.deepEqual(await get(url), solo);
  await get(url + '&decision=accepted', 400);
  await get('/plan?cut=unknown', 409);
  assert.deepEqual(tree(base), before);
  members([{ id: 'desk', links: ['BASE-1'] }]);
  const linked = await get(url);
  assert.notEqual(linked.revision, solo.revision);
  assert.equal(linked.edges[0].prerequisite.workspace, 'desk');
  assert.doesNotMatch(JSON.stringify(linked), /test_compose_selection/);
  address.delete('desk');
  const offline = await get(url);
  assert.ok(offline.problems.some(p => p.kind === 'unavailable'));
  assert.ok(offline.records.some(r => r.id.work === 'FREE-1'));
  address.set('desk', desk);
  assert.deepEqual(await get(url), linked);
  workspace('suite', [['SHIP-1', 'IN_PROGRESS']]);
  await get(url, 409);
});

test('reviewed suggestions bind both current owners and the exact decision, preserving advisory back edges', async t => {
  const { checkedPlan, reviewBinding } = await import('../lib/roadmap-reader/plan-contract.js');
  const { base, read, members, workspace } = fixture(t);
  members([{ id: 'desk', links: ['BASE-1'] }]);
  const before = tree(base);
  const family = read();
  const plan = checkedPlan(family);
  const { consumer, prerequisite } = plan.edges[0];
  const suggestion = { consumer: prerequisite, prerequisite: consumer, origin: 'inferred', strength: 'hard',
    disposition: 'proposed', confidence: 0.72, reason: 'Check the handoff.', evidence: 'design.md#handoff' };
  const check = (edge, decisions, other = family) => checkedPlan(other, { revision: plan.revision, suggestions: [edge], decisions });
  const proposed = check(suggestion);
  assert.ok(Object.isFrozen(proposed.edges[0].consumer));
  assert.notEqual(proposed.revision, plan.revision);
  assert.ok(!proposed.problems.some(p => p.kind === 'cycle'));
  assert.throws(() => check({ ...suggestion, origin: 'declared' }), /inferred/);
  assert.throws(() => check({ ...suggestion, consumer }), /itself/);
  assert.throws(() => check({ ...suggestion, consumer, prerequisite }), /duplicate/i);
  assert.throws(() => check({ ...suggestion, consumer: { ...consumer, work: 'UNKNOWN-1' } }), /unknown/i);
  assert.throws(() => check({ ...suggestion, authorized: true }), /additional properties/);
  const accepted = { ...suggestion, disposition: 'accepted', decision: 'review-1' };
  const decided = edge => new Map([[edge.decision, reviewBinding(plan, edge)]]);
  assert.throws(() => check(accepted), /decision/i);
  assert.throws(() => check({ ...accepted, evidence: 'changed' }, decided(accepted)), /decision/i);
  const rejected = { ...accepted, disposition: 'rejected' };
  assert.throws(() => check(accepted, decided(rejected)), /decision/i);
  assert.ok(!check(rejected, decided(rejected)).problems.some(p => p.kind === 'cycle'));
  const advisory = { ...accepted, strength: 'soft' };
  assert.ok(!check(advisory, decided(advisory)).problems.some(p => p.kind === 'cycle'));
  const hard = check(accepted, decided(accepted));
  assert.deepEqual(hard.problems.find(p => p.kind === 'cycle').path, [consumer, prerequisite, consumer]);
  assert.deepEqual(checkedPlan(family), plan);
  assert.deepEqual(tree(base), before);
  workspace('desk', [['BASE-1', 'COMPLETE']]);
  assert.throws(() => check(accepted, decided(accepted), read()), /source changed/i);
  const current = read();
  assert.throws(() => checkedPlan(current, { revision: current.revision, suggestions: [accepted], decisions: decided(accepted) }), /decision/i);
});

test('a target simulation follows the owning project, dates its evidence and holds an offline branch', async t => {
  const { waveScenario } = await import('../src/components/roadmap/reader/waveScenario.js');
  const { base, cwd, members, workspace, address, resolveWorkspace } = fixture(t);
  workspace('desk', [['BASE-1', 'PLANNED']]);
  members([{ id: 'desk', links: ['BASE-1'] }]);
  const { data, get, read } = await reader(t, cwd, resolveWorkspace);
  const ctx = { data, index: catalog([...data.features, ...data.references]), observations: { rows: [] },
    route: { selection: 'target', target: 'SHIP-1' } };
  const before = tree(base);
  const graph = await get('/plan?cut=' + data.cut), family = await read();
  const view = waveScenario(ctx, { graph, family, workers: 2 });
  assert.equal(data.sourceRevision, family.workspaces[0].sourceRevision);
  assert.deepEqual(view.waves.map(w => w.items.map(i => i.row.id)), [['desk / BASE-1'], ['SHIP-1']]);
  assert.equal(view.path.outside, 1);
  assert.equal(view.timing.missing, 2);
  address.delete('desk');
  const offline = await get('/plan?cut=' + data.cut), disconnected = await read();
  assert.throws(() => waveScenario(ctx, { graph, family: disconnected, workers: 2 }), /source changed/i);
  const held = waveScenario(ctx, { graph: offline, family: disconnected, workers: 2 });
  assert.equal(held.waves.length, 0);
  assert.ok(held.problems.some(p => p.kind === 'unavailable'));
  const unaffected = waveScenario({ ...ctx, route: { selection: 'target', target: 'FREE-1' } },
    { graph: offline, family: disconnected, workers: 2 });
  assert.equal(unaffected.waves[0].items[0].row.id, 'FREE-1');
  assert.deepEqual(tree(base), before);
});
