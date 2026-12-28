// COMP-ROOM-ROADMAP, ROADMAP-15 and History 118: two complete committed plans over HTTP, for every kind of roadmap.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isolatedGitEnv } from './helpers/git-sandbox.js';
import { attachReader } from '../server/roadmap-reader.js';
import { hash } from '../lib/roadmap-journal.js';

const item = (code, fields = {}) => ({ code, description: 'Title ' + code, status: 'PLANNED', level: 'feature', links: [], ...fields });
const needs = (to_code, to_project, strength) => ({ kind: 'depends_on', to_code, ...(to_project && { to_project }), ...(strength && { strength }) });

/** A workspace in its own Git repository, and the reader on it. */
async function world(t, id = 'sample') {
  const parent = mkdtempSync(join(tmpdir(), 'compose-plans-'));
  const root = join(parent, id);
  mkdirSync(join(root, '.compose'), { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=Ann Author', '-c', 'user.email=ann@example.test',
    '-c', 'commit.gpgsign=false', ...args], { env: isolatedGitEnv(), encoding: 'utf8' });
  git('init', '-q');
  const put = (name, data) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), typeof data === 'string' ? data : JSON.stringify(data));
  };
  const commit = (subject) => { git('add', '-A'); git('commit', '-qm', subject); return git('rev-parse', 'HEAD').trim(); };
  const app = express();
  app.use((req, _res, next) => { req.workspace = { id, root }; next(); });
  attachReader(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => { server.close(); rmSync(parent, { recursive: true, force: true }); });
  const call = (path, workspace = id) => fetch('http://127.0.0.1:' + server.address().port + '/api/roadmap/reader' + path,
    { headers: { 'X-Compose-Workspace-Id': workspace } });
  const read = async (path) => { const res = await call(path); assert.equal(res.status, 200, path); return res.json(); };
  return { root, put, commit, call, read, drop: (name) => rmSync(join(root, name), { recursive: true }) };
}
const byId = (plan) => new Map(plan.map((row) => [row.id, row]));

test('a combined roadmap gives two whole plans from its committed records, across projects', async (t) => {
  const w = await world(t);
  const record = (project, code, fields) => w.put('docs/features/' + project + '/' + code + '/feature.json', item(code, fields));
  w.put('.compose/roadmap-portfolio.json', { version: 1, products: [{ id: 'suite', root: '.', projects: ['api', 'ui'].map((id) =>
    ({ id, resources: [{ kind: 'folder', path: 'docs/features/' + id }] })) }] });
  record('api', 'BASE-1'); record('api', 'GONE-1');
  record('ui', 'SHIP-1', { links: [needs('BASE-1', 'api'), needs('GONE-1', 'api', 'soft')] });
  const first = w.commit('First plan');
  w.put('docs/features/ui/SHIP-1/plan.md', 'Only words');
  w.commit('A document, no plan change');
  w.drop('docs/features/api/GONE-1');
  record('ui', 'SHIP-1', { status: 'IN_PROGRESS', links: [needs('NEW-1')] });
  record('ui', 'NEW-1');
  const last = w.commit('Second plan');
  record('ui', 'NEW-1', { status: 'BLOCKED' }); // not committed: in neither plan

  const { cut } = await w.read('');
  const history = await w.read('/history?cut=' + cut);
  assert.deepEqual(history.revisions.map((r) => [r.sha, r.actor, r.reason, r.kind]),
    [[last, 'Ann Author', 'Second plan', 'records'], [first, 'Ann Author', 'First plan', 'records']]);
  const plans = await w.read('/history/plans?cut=' + cut + '&old=' + first + '&recent=' + last);
  assert.equal(plans.readable, true);
  assert.equal(plans.kind, 'records');
  assert.deepEqual([...byId(plans.earlier).keys()].sort(), ['api:BASE-1', 'api:GONE-1', 'ui:SHIP-1']);
  assert.deepEqual([...byId(plans.later).keys()].sort(), ['api:BASE-1', 'ui:NEW-1', 'ui:SHIP-1']);
  assert.deepEqual(byId(plans.earlier).get('ui:SHIP-1').depends_on, ['api:BASE-1']);
  assert.deepEqual(byId(plans.later).get('ui:SHIP-1').depends_on, ['ui:NEW-1']);
  assert.equal(byId(plans.later).get('ui:NEW-1').status, 'PLANNED');
  assert.deepEqual(plans.changes.map((c) => c.id).sort(), ['api:GONE-1', 'ui:NEW-1', 'ui:SHIP-1']);
});

const manifest = (projects) => ({ version: 1, products: [{ id: 'suite', root: '.', projects: projects.map(([id, records]) =>
  ({ id, ...(records && { records }), resources: [{ kind: 'folder', path: 'src/' + id }] })) }] });

test('a project that left the combined roadmap is in none of its old plans', async (t) => {
  const w = await world(t);
  const record = (project, code, fields) => w.put('docs/features/' + project + '/' + code + '/feature.json', item(code, fields));
  for (const id of ['api', 'ui']) w.put('src/' + id + '/index.js', '');
  w.put('.compose/roadmap-portfolio.json', manifest([['api'], ['ui']]));
  record('api', 'BASE-1', { links: [needs('SECRET-1', 'ui')] });
  record('ui', 'SECRET-1');
  const first = w.commit('Both projects');
  record('ui', 'SECRET-1', { status: 'IN_PROGRESS' });
  const middle = w.commit('Only the project that leaves');
  w.put('.compose/roadmap-portfolio.json', manifest([['api']]));
  record('api', 'BASE-1', { status: 'IN_PROGRESS' });
  const last = w.commit('One project');

  const { cut } = await w.read('');
  const history = await w.read('/history?cut=' + cut);
  assert.doesNotMatch(JSON.stringify(history.revisions), /ui:/);
  assert.equal(history.revisions.some((r) => r.sha === middle), false);
  const plans = await w.read('/history/plans?cut=' + cut + '&old=' + first + '&recent=' + last);
  assert.equal(plans.readable, true);
  assert.doesNotMatch(JSON.stringify(plans), /ui:/);
  assert.deepEqual(plans.changes.map((c) => [c.id, c.before.status, c.after.status]), [['api:BASE-1', 'PLANNED', 'IN_PROGRESS']]);
});

test('the recorded changes of a project that left are not shown either', async (t) => {
  const w = await world(t);
  for (const id of ['api', 'ui']) w.put('src/' + id + '/index.js', '');
  w.put('.compose/roadmap-portfolio.json', manifest([['api']]));
  w.put('docs/features/api/BASE-1/feature.json', item('BASE-1'));
  let previous = null;
  [['ui', 'SECRET-1', []], ['api', 'BASE-1', [needs('SECRET-1', 'ui'), needs('BASE-2')]]].forEach(([project, code, links], i) => {
    const body = { sequence: i + 1, previous, workspace: 'sample', ts: '2026-12-01T00:00:0' + i + '.000Z', actor: 'Ann', reason: 'Why ' + code,
      operation: 'edit', project, code, before: JSON.stringify(item(code, { links })), after: JSON.stringify(item(code, { links, status: 'IN_PROGRESS' })) };
    previous = hash(body);
    w.put('.compose/roadmap-changes/' + String(i + 1).padStart(10, '0') + '.json', { ...body, checksum: previous });
  });
  w.commit('One project');
  const { cut } = await w.read('');
  const { events } = await w.read('/history?cut=' + cut);
  assert.deepEqual(events.map((e) => [e.id, e.before.depends_on, e.after.depends_on]), [['api:BASE-1', ['api:BASE-2'], ['api:BASE-2']]]);
});

test('changes made before a project folder moved stay with the commit that made them', async (t) => {
  const w = await world(t);
  const record = (folder, code, fields) => w.put(folder + '/' + code + '/feature.json', item(code, fields));
  w.put('src/api/index.js', '');
  w.put('.compose/roadmap-portfolio.json', manifest([['api', 'old/place']]));
  record('old/place', 'SHIP-1');
  const first = w.commit('Planned');
  record('old/place', 'SHIP-1', { status: 'COMPLETE' });
  const done = w.commit('Shipped');
  w.put('.compose/roadmap-portfolio.json', manifest([['api', 'new/place']]));
  w.drop('old/place');
  record('new/place', 'SHIP-1', { status: 'COMPLETE' });
  const moved = w.commit('Move the folder');

  const { cut } = await w.read('');
  const { revisions } = await w.read('/history?cut=' + cut);
  assert.deepEqual(revisions.map((r) => [r.sha, r.changes?.map((c) => [c.id, c.before.status, c.after.status])]),
    [[moved, []], [done, [['api:SHIP-1', 'PLANNED', 'COMPLETE']]], [first, undefined]]);
});

test('a single project kept as records compares too, an unreadable record is named and never called removed', async (t) => {
  const w = await world(t);
  w.put('docs/features/A-1/feature.json', { code: 'A-1', description: 'Alpha', status: 'PLANNED', phase: 'Now' });
  w.put('docs/features/B-1/feature.json', { code: 'B-1', description: 'Beta', status: 'PLANNED', phase: 'Now', depends_on: ['A-1'] });
  const first = w.commit('One');
  w.put('docs/features/A-1/feature.json', '{ broken');
  w.put('docs/features/B-1/feature.json', { code: 'B-1', description: 'Beta', status: 'PLANNED', phase: 'Later', depends_on: ['A-1'] });
  const last = w.commit('Two');
  const { cut } = await w.read('');
  await w.read('/history?cut=' + cut);
  const plans = await w.read('/history/plans?cut=' + cut + '&old=' + first + '&recent=' + last);
  assert.deepEqual(plans.omitted, ['A-1']);
  assert.deepEqual(plans.changes.map((c) => [c.id, c.before.phase, c.after.phase]), [['B-1', 'Now', 'Later']]);
  assert.deepEqual(plans.changes[0].before.depends_on, plans.changes[0].after.depends_on);
});

test('a roadmap kept as text gives both whole plans, and only plans this cut has named', async (t) => {
  const w = await world(t);
  w.put('.compose/compose.json', { paths: { roadmap: 'docs/ROADMAP.md' } });
  mkdirSync(join(w.root, 'docs/features'), { recursive: true });
  const shas = ['PLANNED', 'BLOCKED', 'IN_PROGRESS'].map((status) => {
    w.put('docs/ROADMAP.md', '### SHIP-1 — Ship\n**Status:** ' + status + '\n\n### SAME-1 — Same\n**Status:** PLANNED\n');
    return w.commit(status);
  });
  const { cut } = await w.read('');
  const path = (old, recent, c = cut) => '/history/plans?cut=' + c + '&old=' + old + '&recent=' + recent;
  assert.equal((await w.call(path(shas[0], shas[2]))).status, 400); // nothing named yet
  await w.read('/history?cut=' + cut);
  const plans = await w.read(path(shas[0], shas[2]));
  assert.deepEqual(plans.earlier.map((r) => [r.id, r.status]), [['SHIP-1', 'PLANNED'], ['SAME-1', 'PLANNED']]);
  assert.deepEqual(plans.changes.map((c) => c.id), ['SHIP-1']);
  assert.equal((await w.call(path(shas[2], shas[0]))).status, 400);
  assert.equal((await w.call(path('HEAD', shas[2]))).status, 400);
  assert.equal((await w.call(path(shas[0], shas[2], 'gone'))).status, 409);
  assert.equal((await w.call(path(shas[0], shas[2]), 'other')).status, 409);
});

test('no plan is offered when a project of a combined roadmap is not in Git, or nothing is', async (t) => {
  const w = await world(t);
  w.put('.compose/roadmap-portfolio.json', { version: 1, products: [{ id: 'suite', root: '.', projects: ['api', 'ui'].map((id) =>
    ({ id, resources: [{ kind: 'folder', path: 'docs/features/' + id }] })) }] });
  w.put('docs/features/api/BASE-1/feature.json', item('BASE-1'));
  mkdirSync(join(w.root, 'docs/features/ui'), { recursive: true });
  w.commit('Only one project');
  w.put('docs/features/ui/SHIP-1/feature.json', item('SHIP-1'));
  const { cut } = await w.read('');
  assert.deepEqual((await w.read('/history?cut=' + cut)).revisions, []);
});
