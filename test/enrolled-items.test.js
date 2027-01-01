/**
 * The phone lists what an enrolled project keeps in its shared roadmap (COMP-ROOM-ACCEPTANCE F-12a). Those records are not
 * items of the workspace, so the list of an enrolled project was empty.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import express from 'express';
import { VisionStore } from '../server/vision-store.js';
import { computeDivergence } from '../src/components/vision/shared/completionDivergence.js';
import { WorkspaceRuntime } from '../server/workspace-runtime.js';
import { getTargetRoot, switchProject } from '../server/project-root.js';
import { pollUntil } from './helpers/poll-until.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { hash } from '../lib/roadmap-journal.js';

const SHA = 'a'.repeat(64), RECORDS = '.compose/roadmaps/cut/records';
const roots = [], servers = [];
const write = (file, value) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const folder = () => { const root = realpathSync(mkdtempSync(join(tmpdir(), 'enrolled-items-'))); roots.push(root); return root; };
const record = (root, code, extra) => write(join(root, RECORDS, code, 'feature.json'), { code, description: `Work ${code}`, status: 'PLANNED', level: 'feature', links: [], ...extra });

function enrol(root) {
  write(join(root, '.compose/compose.json'), { workspaceId: 'desk', paths: { roadmap: 'docs/ROADMAP.md' } });
  const evidence = { source: 'docs/ROADMAP.md', rows: [], entries: [], changes: [], tasks: [], groups: [], claims: [], history: { events: [], invalid: 0, hasLog: false } };
  write(join(root, '.compose/roadmaps', SHA, 'evidence.json'), evidence);
  write(join(root, '.compose/roadmap-portfolio.json'), {
    version: 1,
    enrollment: { workspace: 'desk', project: 'hist-desk', digest: SHA, revision: SHA, catalog: SHA, evidence: hash(evidence) },
    products: [{ id: 'hist-desk', root: '.', projects: [{ id: 'hist-desk', records: RECORDS, resources: [{ kind: 'folder', path: '.' }] }] }],
  });
}

async function serve(root) {
  const store = new VisionStore(join(root, 'data'));
  const app = express();
  app.use(express.json());
  attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: root, capabilities: { guard: false } });
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  servers.push(server);
  const get = async (at) => (await fetch(`http://127.0.0.1:${server.address().port}/api/vision/${at}`, { headers: { Connection: 'close' } })).json();
  return { store, get, at: `http://127.0.0.1:${server.address().port}` };
}

let desk, enrolledRoot;
before(async () => {
  enrolledRoot = folder();
  enrol(enrolledRoot);
  record(enrolledRoot, 'HD-1', { description: 'Print the report', status: 'COMPLETE', priority: 'P1' });
  record(enrolledRoot, 'HD-2', { status: 'PARTIAL' });
  desk = await serve(enrolledRoot);
});
after(() => { for (const s of servers) s.close(); for (const root of roots) rmSync(root, { recursive: true, force: true }); });

test('F-12a: the records of an enrolled project are given beside its items, with title, status and code', async () => {
  assert.deepEqual([(await desk.get('items')).items, (await desk.get('items')).enrolled], [[], true]);
  const { items, why } = await desk.get('enrolled-items');
  assert.equal(why, undefined);
  assert.deepEqual(items.map((i) => [i.featureCode, i.title, i.status, i.record.priority, i.enrolled]), [
    ['HD-1', 'Print the report', 'complete', 'P1', true], ['HD-2', 'Work HD-2', 'in_progress', null, true]]);
});

test('F-12a: a record made later is there at the next read, and a record that is also an item is listed once', async () => {
  record(enrolledRoot, 'HD-9', { description: 'Phone idea to item' });
  assert.ok((await desk.get('enrolled-items')).items.some((i) => i.title === 'Phone idea to item'));
  desk.store.createItem({ type: 'feature', title: 'HD-2', featureCode: 'HD-2' });
  assert.ok(!(await desk.get('enrolled-items')).items.some((i) => i.featureCode === 'HD-2'));
});

test('F-12a: a roadmap that cannot be read is said, it is not an empty one', async () => {
  const root = folder();
  enrol(root);
  write(join(root, '.compose/roadmap-portfolio.json'), '{ cut off');
  const { get } = await serve(root);
  const answer = await get('enrolled-items');
  assert.deepEqual(answer.items, []);
  assert.ok(answer.why);
  // Another listed project without its folder is not that: this project is all there.
  enrol(root);
  record(root, 'HD-1', { description: 'Print the report' });
  const file = join(root, '.compose/roadmap-portfolio.json'), list = JSON.parse(readFileSync(file, 'utf8'));
  write(file, { ...list, products: [...list.products, { id: 'gone', name: 'Gone', root: 'gone' }] });
  assert.deepEqual([(await get('enrolled-items')).items.map((i) => i.title), (await get('enrolled-items')).why], [['Print the report'], undefined]);
  rmSync(join(root, RECORDS), { recursive: true });
  assert.deepEqual((await get('enrolled-items')).absent, ['hist-desk']);
});

test('F-12a: a project with its own feature folders has no such list', async () => {
  const { get } = await serve(folder());
  assert.equal('enrolled' in await get('items'), false);
  assert.deepEqual(await get('enrolled-items'), { items: [] });
});

// ---- C6-D-8: an item of the workspace that stands for a shared record shows what the record says -----------------------------
const post = async (desk, body) => (await fetch(`${desk.at}/api/vision/items`, {
  method: 'POST', headers: { 'content-type': 'application/json', Connection: 'close' }, body: JSON.stringify(body),
})).json();

test('C6-D-8: an item made for a finished record is complete in the answer, the list and the detail', async () => {
  const made = await post(desk, { type: 'feature', title: 'Print it', phase: 'planning', featureCode: 'HD-1' });
  assert.equal(made.status, 'complete');
  assert.equal((await desk.get('items')).items.find((i) => i.id === made.id).status, 'complete');
  assert.equal((await desk.get(`items/${made.id}`)).status, 'complete');
});

test('C6-D-8: the item follows the record when it moves, and keeps what was set on it until then', async () => {
  record(enrolledRoot, 'HD-3', { status: 'IN_PROGRESS' });
  const { id } = await post(desk, { type: 'feature', title: 'Filter', phase: 'planning', featureCode: 'HD-3' });
  const now = async () => (await desk.get('items')).items.find((i) => i.id === id).status;
  assert.equal(await now(), 'in_progress');
  for (const status of ['review', 'blocked']) { // blocked: a build that failed, the record says nothing new
    desk.store.updateItem(id, { status });
    assert.equal(await now(), status);
  }
  record(enrolledRoot, 'HD-3', { status: 'PARKED' });
  assert.equal(await now(), 'parked');
});

test('C6-D-8: documents of an enrolled project never outvote the shared record, also after a restart and on an open page', async (t) => {
  const root = folder(), oldRoot = getTargetRoot();
  enrol(root);
  record(root, 'HD-1', { status: 'COMPLETE' });
  record(root, 'HD-3', { status: 'IN_PROGRESS' });
  for (const code of ['HD-1', 'HD-3']) write(join(root, 'docs/features', code, 'design.md'), `# ${code}\n\n**Status:** Planned\n\nWords\n`);
  const status = (context, code) => context.store.getItemByFeatureCode(code).status;
  let runtime = new WorkspaceRuntime(express());
  t.after(() => { runtime.close(); switchProject(oldRoot); });
  let context = runtime.switch(root);
  assert.deepEqual([status(context, 'HD-1'), status(context, 'HD-3')], ['complete', 'in_progress']);
  context.store.updateItem(context.store.getItemByFeatureCode('HD-3').id, { status: 'review' });
  runtime.close();
  runtime = new WorkspaceRuntime(express());
  context = runtime.switch(root);
  assert.deepEqual([status(context, 'HD-1'), status(context, 'HD-3')], ['complete', 'review']);
  // macOS can lose a change made right after a watch starts, so make the same change again until it is told.
  const park = () => record(root, 'HD-3', { status: 'PARKED' });
  park();
  await pollUntil(() => status(context, 'HD-3') === 'parked', 'the open project follows the record', { again: park });
});

// Keep the real watchers, workspace, records and store. Drop the native change
// notifications before the write so this cannot pass by winning the startup race.
test('an enrolled record missed on open and on watch restart reaches the active store without a refresh', async t => {
  const root = folder(), oldRoot = getTargetRoot();
  enrol(root);
  const code = 'HD-7';
  record(root, code, { status: 'PLANNED' });
  write(join(root, 'docs/features', code, 'design.md'), '# A task\n\n**Status:** Planned\n');
  const runtime = new WorkspaceRuntime(express());
  t.after(() => { runtime.close(); switchProject(oldRoot); });
  const first = runtime.switch(root);
  const status = () => first.store.getItemByFeatureCode(code).status;
  const dropChanges = () => {
    const native = first.fileWatcher.watchers.filter(w => w.listenerCount?.('change'));
    assert.ok(native.length, 'the OS watches are actually running');
    for (const watcher of native) watcher.removeAllListeners('change');
  };
  assert.equal(status(), 'planned');
  dropChanges();
  record(root, code, { status: 'IN_PROGRESS' });
  await pollUntil(() => status() === 'in_progress', 'recover the first missed edit without a GET');
  assert.equal(runtime.switch(root), first, 'refresh restarts watchers in the same context');
  assert.equal(status(), 'in_progress');
  dropChanges();
  record(root, code, { status: 'PARKED' });
  await pollUntil(() => status() === 'parked', 'recover the missed edit after restart');
});

test('a suspended project cancels its pending record check while the next project catches up', async t => {
  const oldRoot = getTargetRoot(), runtime = new WorkspaceRuntime(express());
  t.after(() => { runtime.close(); switchProject(oldRoot); });
  const open = () => {
    const root = folder();
    enrol(root);
    record(root, 'HD-8', { status: 'PLANNED' });
    write(join(root, 'docs/features/HD-8/design.md'), '# Task\n');
    const context = runtime.switch(root);
    for (const watcher of context.fileWatcher.watchers) watcher.removeAllListeners?.('change');
    return { root, status: () => context.store.getItemByFeatureCode('HD-8').status };
  };
  const previous = open();
  record(previous.root, 'HD-8', { status: 'COMPLETE' });
  const current = open();
  record(current.root, 'HD-8', { status: 'PARKED' });
  await pollUntil(() => current.status() === 'parked', 'the new project reads its own pending edit');
  assert.equal(previous.status(), 'planned', 'the stopped project does no background work');
  runtime.switch(previous.root);
  assert.equal(previous.status(), 'complete', 'resuming reads the right project');
});

test('a feature completed on the roadmap is complete in the tracker too, and nothing says the two differ', async () => {
  record(enrolledRoot, 'HD-4', { status: 'PLANNED' });
  const { id } = await post(desk, { type: 'feature', title: 'Sort', phase: 'planning', featureCode: 'HD-4' });
  const now = async () => (await desk.get('items')).items.find((i) => i.id === id).status;
  assert.equal(await now(), 'planned');
  record(enrolledRoot, 'HD-4', { status: 'COMPLETE' });
  assert.equal(await now(), 'complete');
  assert.equal(computeDivergence(await now(), { commit_sha: 'a'.repeat(40) }).diverged, false);
});
