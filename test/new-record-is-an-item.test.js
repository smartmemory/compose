/**
 * C6-D-5: a record made while the server runs is a work item at once and exactly once, whoever made it. Real WorkspaceRuntime,
 * store, scan and fs.watch, and the real promotion of an idea.
 */
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { once } from 'node:events';
import path from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { WebSocket } from 'ws';
import { WorkspaceRuntime } from '../server/workspace-runtime.js';
import { getTargetRoot, switchProject } from '../server/project-root.js';
import { pollUntil } from './helpers/poll-until.js';

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
// Make a change, and make the same change again while the watch has not told it.
const untilTold = async (change, check, label) => { change(); await pollUntil(check, label, { again: change }); };
const record = (code, more) => JSON.stringify({ code, description: 'Item ' + code, status: 'PLANNED', ...more });

async function open(t, { empty = false } = {}) {
  const oldRoot = getTargetRoot(), dir = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'new-record-')));
  const roots = Object.fromEntries(['a', 'b'].map((id) => {
    const root = path.join(dir, id);
    write(path.join(root, '.compose/compose.json'), JSON.stringify({ workspaceId: id, capabilities: { stratum: false } }));
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    if (!empty) write(path.join(root, 'docs/features/OLD-1/feature.json'), record('OLD-1'));
    return [id, root];
  }));
  const app = express(), server = http.createServer(app), runtime = new WorkspaceRuntime(server);
  app.use(express.json(), (req, _res, next) => {
    const id = req.get('X-Compose-Workspace-Id');
    if (id) req.workspace = { id, root: roots[id] };
    next();
  }, (req, res, next) => runtime.handle(req, res, next));
  server.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => {
    runtime.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    switchProject(oldRoot);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const context = runtime.switch(roots.a);
  const call = async (url, { method = 'GET', body, id = 'a' } = {}) => (await fetch('http://127.0.0.1:' + server.address().port + url, {
    method, headers: { 'content-type': 'application/json', 'X-Compose-Workspace-Id': id }, body: body && JSON.stringify(body),
  })).json();
  const codes = async (id) => (await call('/api/vision/items', { id })).items.map((item) => item.lifecycle?.featureCode ?? item.featureCode).sort();
  /** An open page of the project on screen: everything it is told on one of its two connections. */
  const page = async (channel) => {
    server.once('upgrade', (req, socket, head) => channel.wss.handleUpgrade(req, socket, head, (ws) => channel.wss.emit('connection', ws, req)));
    const told = [], ws = new WebSocket('ws://127.0.0.1:' + server.address().port);
    t.after(() => ws.terminate());
    ws.on('message', (text) => told.push(JSON.parse(text)));
    await once(ws, 'open');
    return told;
  };
  return { dir, roots, runtime, context, call, codes, page, held: () => [...context.store.items.values()].map((item) => item.lifecycle?.featureCode).sort() };
}

test('a promoted idea is an item at once and once', async (t) => {
  const at = await open(t);
  const idea = await at.call('/api/ideabox/ideas', { method: 'POST', body: { title: 'Print the week' } });
  const made = await at.call('/api/ideabox/ideas/' + (idea.id ?? idea.idea?.id) + '/promote', { method: 'POST', body: { featureCode: 'NEW-1' } });
  assert.equal(made.featureCode, 'NEW-1', JSON.stringify(made));
  assert.deepEqual(await at.codes(), ['NEW-1', 'OLD-1']);
  assert.deepEqual(await at.codes(), ['NEW-1', 'OLD-1']);
});

test('a folder made by hand, or moved in whole, reaches the open page without a read', async (t) => {
  const at = await open(t);
  let told = 0;
  const tell = at.context.visionServer.scheduleBroadcast.bind(at.context.visionServer);
  at.context.visionServer.scheduleBroadcast = () => { told++; tell(); };
  await untilTold(() => write(path.join(at.roots.a, 'docs/features/HAND-1/feature.json'), record('HAND-1')),
    () => at.held().includes('HAND-1'), 'the record made by hand is an item');
  write(path.join(at.dir, 'outside/feature.json'), record('MOVED-1'));
  const outside = path.join(at.dir, 'outside'), inside = path.join(at.roots.a, 'docs/features/MOVED-1');
  await untilTold(() => { if (fs.existsSync(inside)) fs.renameSync(inside, outside); fs.renameSync(outside, inside); },
    () => at.held().includes('MOVED-1'), 'the record moved in is an item');
  assert.deepEqual(at.held(), ['HAND-1', 'MOVED-1', 'OLD-1']);
  assert.ok(told >= 2);
});

test('the first record of a project without a features folder comes in as well', async (t) => {
  const at = await open(t, { empty: true });
  await untilTold(() => write(path.join(at.roots.a, 'docs/features/FIRST-1/feature.json'), record('FIRST-1')),
    () => at.held().includes('FIRST-1'), 'the first record is an item');
});

// Keep the real workspace, store, files and native watches. Suppress only
// delivery of the OS event so a second save or an API read cannot rescue us.
function missChanges(context) {
  const native = context.fileWatcher.watchers.filter(w => w.listenerCount?.('change'));
  assert.ok(native.length, 'the native watches started');
  for (const watcher of native) watcher.removeAllListeners('change');
}

test('one local record write reaches the store if the OS misses it on open or restart', async (t) => {
  const at = await open(t, { empty: true });
  const code = 'TEST-ONCE-1', file = path.join(at.roots.a, 'docs/features', code, 'feature.json');
  missChanges(at.context);
  write(file, record(code));
  await pollUntil(() => at.held().includes(code), 'the first record reaches the store without another save', { timeoutMs: 8000 });
  const item = () => at.context.store.getItemByFeatureCode(code);
  const original = item().id;
  assert.equal(item().status, 'planned');
  assert.equal(at.runtime.switch(at.roots.a), at.context);
  missChanges(at.context);
  write(file, record(code, { status: 'COMPLETE' }));
  await pollUntil(() => item().status === 'complete', 'the one status change reaches the restarted watch', { timeoutMs: 8000 });
  assert.equal(item().id, original);
  assert.deepEqual(at.held(), [code]);
});

test('switching projects cancels the first local check and starts one for the new project', async (t) => {
  const at = await open(t);
  missChanges(at.context);
  write(path.join(at.roots.a, 'docs/features/TEST-LEFT-1/feature.json'), record('TEST-LEFT-1'));
  const current = at.runtime.switch(at.roots.b);
  missChanges(current);
  const old = current.store.getItemByFeatureCode('OLD-1');
  current.store.updateItem(old.id, { status: 'review' });
  write(path.join(at.roots.b, 'docs/features/TEST-HERE-1/feature.json'), record('TEST-HERE-1'));
  await pollUntil(() => current.store.getItemByFeatureCode('TEST-HERE-1'), 'the new project catches up', { timeoutMs: 8000 });
  assert.deepEqual(at.held(), ['OLD-1'], 'the previous store stayed asleep');
  assert.equal(current.store.getItemByFeatureCode('OLD-1').status, 'review', 'the live edit stays');
  assert.equal(at.runtime.switch(at.roots.a), at.context);
  assert.deepEqual(at.held(), ['OLD-1', 'TEST-LEFT-1'], 'the former project catches up on return');
});

test('after switching projects one record write reaches the open page, also if the OS misses it', async (t) => {
  const at = await open(t);
  const current = at.runtime.switch(at.roots.b);
  missChanges(current);
  const told = await at.page(current.visionServer);
  const has = (frame) => (frame.items ?? []).some((item) => item.lifecycle?.featureCode === 'TEST-TOLD-1');
  await pollUntil(() => told.some((frame) => frame.type === 'hydrate'), 'the page has its first list');
  assert.equal(told.some(has), false);
  write(path.join(at.roots.b, 'docs/features/TEST-TOLD-1/feature.json'), record('TEST-TOLD-1'));
  await pollUntil(() => told.some((frame) => frame.type === 'visionState' && has(frame)), 'the page is told without another save or read', { timeoutMs: 8000 });
});

test('taking a record in leaves the others alone: what a person set, a removed item, an item not started yet', async (t) => {
  const at = await open(t);
  const { store } = at.context, old = store.getItemByFeatureCode('OLD-1');
  write(path.join(at.roots.a, 'docs/features/GONE-1/feature.json'), record('GONE-1'));
  assert.deepEqual(await at.codes(), ['GONE-1', 'OLD-1']);
  store.deleteItem(store.getItemByFeatureCode('GONE-1').id); // the page refuses this one, see C9-G12-2 below
  store.updateItem(old.id, { status: 'review' });
  store.createItem({ type: 'feature', title: 'By hand', phase: 'planning', featureCode: 'WAIT-1' });
  write(path.join(at.roots.a, 'docs/features/WAIT-1/feature.json'), record('WAIT-1'));
  write(path.join(at.roots.a, 'docs/features/HALF-1/feature.json'), '{ "code": ');
  assert.deepEqual(await at.codes(), ['OLD-1', 'WAIT-1']);
  assert.equal(store.items.get(old.id).status, 'review');
  write(path.join(at.roots.a, 'docs/features/HALF-1/feature.json'), record('HALF-1'));
  assert.deepEqual(await at.codes(), ['HALF-1', 'OLD-1', 'WAIT-1']);
});

test('C9-G12-2: Delete refuses an item that its files would bring back, and removes the others for good', async (t) => {
  const at = await open(t);
  write(path.join(at.roots.a, 'tool/README.md'), '# Tool');
  write(path.join(at.roots.a, 'docs/bugs/BUG-1/description.md'), 'It breaks');
  const { store } = at.context, add = (more) => store.createItem({ type: 'feature', phase: 'planning', ...more });
  const kept = store.getItemByFeatureCode('OLD-1'), other = add({ title: 'Other' }), loose = add({ title: 'A thought' });
  const twin = add({ title: 'Twin', featureCode: 'OLD-1' }), track = add({ type: 'track', title: 'tool' }), bug = add({ title: 'BUG-1', featureCode: 'BUG-1' });
  store.createConnection({ fromId: kept.id, toId: other.id, type: 'informs' });
  store.createConnection({ fromId: loose.id, toId: other.id, type: 'informs' });
  const remove = (item) => at.call('/api/vision/items/' + item.id, { method: 'DELETE' });
  for (const item of [kept, track, bug, loose, twin]) {
    const detail = await at.call('/api/vision/items/' + item.id);
    assert.equal(detail.keptByFiles, [kept, track, bug].includes(item), item.title);
  }
  assert.deepEqual(await remove(twin), { ok: true }, 'a double: the item of the folder stays');
  const said = await remove(kept);
  assert.equal(said.code, 'ITEM_HAS_FILES');
  assert.match(said.error, /not deleted.*docs\/features\/OLD-1.*Kill.*archive/);
  assert.match((await remove(track)).error, /not deleted.*tool/);
  assert.match((await remove(bug)).error, /not deleted.*docs\/bugs\/BUG-1/);
  assert.deepEqual(await remove(loose), { ok: true });
  assert.ok(fs.existsSync(path.join(at.roots.a, 'docs/features/OLD-1/feature.json')));

  at.runtime.close();
  const again = new WorkspaceRuntime(http.createServer());
  t.after(() => again.close());
  const after = again.switch(at.roots.a).store;
  assert.equal(after.items.get(kept.id).title, kept.title);
  assert.equal(after.items.has(loose.id), false);
  assert.deepEqual([...after.connections.values()].map((c) => [c.fromId, c.toId]), [[kept.id, other.id]], 'the drawn link of the kept item stays, the one of the deleted item is gone');
});

test('fix12 point 10: a record whose status moves while the server runs moves its item, and only then', async (t) => {
  const at = await open(t);
  const { store } = at.context, now = () => store.getItemByFeatureCode('OLD-1').status, file = path.join(at.roots.a, 'docs/features/OLD-1/feature.json');
  store.updateItem(store.getItemByFeatureCode('OLD-1').id, { status: 'ready' });
  write(file, record('OLD-1', { description: 'Another text' }));
  await at.codes();
  assert.equal(now(), 'ready', 'the record says the same as before: what a person set stays');
  await untilTold(() => write(file, record('OLD-1', { status: 'COMPLETE' })), () => now() === 'complete', 'the completion reaches the open page without a read');
  store.updateItem(store.getItemByFeatureCode('OLD-1').id, { completion_projection: { verified_by: 'the build' } });
  write(file, record('OLD-1', { status: 'COMPLETE', description: 'Done' }));
  await at.codes();
  assert.equal(store.getItemByFeatureCode('OLD-1').completion_projection.verified_by, 'the build');
});

test('a project in the background: the list has a record a command wrote there', async (t) => {
  const at = await open(t);
  at.runtime.switch(at.roots.b);
  write(path.join(at.roots.a, 'docs/features/BACK-1/feature.json'), record('BACK-1'));
  assert.deepEqual(await at.codes('a'), ['BACK-1', 'OLD-1']);
  assert.deepEqual(await at.codes('b'), ['OLD-1']);
  write(path.join(at.roots.a, 'docs/features/BACK-2/feature.json'), record('BACK-2'));
  at.runtime.switch(at.roots.a);
  assert.deepEqual(at.held(), ['BACK-1', 'BACK-2', 'OLD-1']);
});

test('fix23 point 3: an item that leaves this checkout, and comes back, reaches the open page without a read', async (t) => {
  const at = await open(t), { visionServer } = at.context, folder = path.join(at.roots.a, 'docs/features/OLD-1');
  let shown = 0;
  const tell = visionServer.scheduleBroadcast.bind(visionServer);
  visionServer.scheduleBroadcast = () => { shown = visionServer._stampedState().items.filter((item) => item.notHere).length; tell(); };
  await at.codes();
  const aside = path.join(at.dir, 'aside');
  await untilTold(() => { if (fs.existsSync(aside)) fs.renameSync(aside, folder); fs.renameSync(folder, aside); }, () => shown === 1, 'the page is told that the item is not here');
  await untilTold(() => { if (fs.existsSync(folder)) fs.renameSync(folder, aside); fs.renameSync(aside, folder); }, () => shown === 0, 'the page is told that it is back');
  assert.deepEqual(at.held(), ['OLD-1']);
});
