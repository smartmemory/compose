/**
 * A document save must not undo edits that live only in the vision store, and
 * selecting the open workspace again must not drop a waiting document update.
 * Real WorkspaceRuntime, store and feature scan. The re-scan tests use the real
 * fs.watch; the waiting-update tests feed events by hand to hit the 100 ms wait.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { WorkspaceRuntime } from '../server/workspace-runtime.js';
import { getTargetRoot, switchProject } from '../server/project-root.js';
import { pollUntil } from './helpers/poll-until.js';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function openWorkspace(t, { paths = {}, prepare } = {}) {
  const oldRoot = getTargetRoot();
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'watcher-store-')));
  const root = path.join(dir, 'a');
  const features = path.join(root, paths.features || 'docs/features');
  write(path.join(root, '.compose/compose.json'), JSON.stringify({ workspaceId: 'a', capabilities: { stratum: false }, paths }));
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  prepare?.({ dir, root });
  write(path.join(features, 'AA-1/design.md'), '# AA\n\ntext\n');
  write(path.join(features, 'BB-1/design.md'), '# BB\n\ntext\n');
  const app = express();
  const runtime = new WorkspaceRuntime(http.createServer(app));
  t.after(() => {
    runtime.close();
    switchProject(oldRoot);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const context = runtime.switch(root);
  const sent = [];
  context.fileWatcher.broadcast = (message) => sent.push(message);
  return { dir, root, features, runtime, context, sent };
}

/** Set a status and a blocks link in the store only, as the cockpit does. */
function editInStore({ store }) {
  const aa = store.getItemByFeatureCode('AA-1');
  const bb = store.getItemByFeatureCode('BB-1');
  assert.ok(aa && bb, 'both features were seeded');
  store.updateItem(aa.id, { status: 'in_progress' });
  store.createConnection({ fromId: aa.id, toId: bb.id, type: 'blocks' });
  return () => ({
    status: store.items.get(aa.id).status,
    blocks: [...store.connections.values()].filter((c) => c.type === 'blocks').length,
    note: store.items.get(bb.id).description,
  });
}

async function saveNote({ features, sent }, textIsSent = true) {
  await pause(300); // let the events of the setup writes pass
  write(path.join(features, 'BB-1/design.md'), '# BB\n\nsaved again\n');
  const arrived = () => sent.some((m) => m.path.endsWith('BB-1/design.md') && m.content.includes('saved again'));
  if (textIsSent) await pollUntil(arrived, 'the saved text is sent');
  await pause(300); // a features event may come after the docs one
}

for (const [name, paths] of [
  ['default paths', {}],
  ['a custom features path inside docs', { features: 'docs/specs' }],
]) {
  test(`${name}: saving a document keeps a status and link set only in the store`, async (t) => {
    const workspace = openWorkspace(t, { paths });
    const read = editInStore(workspace.context);
    await saveNote(workspace);
    const { status, blocks } = read();
    assert.deepEqual({ status, blocks }, { status: 'in_progress', blocks: 1 });
  });
}

for (const [name, options] of [
  ['a features path outside docs', { paths: { features: 'specs/features' } }],
  ['docs/features linked to another directory', {
    textIsSent: false, // it lies outside the project: the file route does not give it out, so the watcher does not either
    prepare({ dir, root }) {
      fs.mkdirSync(path.join(dir, 'elsewhere'));
      fs.symlinkSync(path.join(dir, 'elsewhere'), path.join(root, 'docs/features'), 'dir');
    },
  }],
]) {
  test(`${name}: saving a document still re-scans`, async (t) => {
    const workspace = openWorkspace(t, options);
    const read = editInStore(workspace.context);
    await saveNote(workspace, options.textIsSent);
    await pollUntil(() => read().note?.includes('saved again'), 'the re-scan reads the document');
    if (options.textIsSent === false) assert.deepEqual(workspace.sent.filter((m) => m.path.includes('BB-1')), []);
    // What a person set stays: the status, as the files say nothing new about it (C6-D-4), and the link (A16-F2).
    const { status, blocks } = read();
    assert.deepEqual({ status, blocks }, { status: 'in_progress', blocks: 1 });
  });
}

test('A08-Nc: open pages hear of a gate whose document changed or went away, and only then', async (t) => {
  const emit = handFedEvents(t);
  const { features, context, runtime, root } = openWorkspace(t);
  runtime.switch(root);
  const file = path.join(features, 'AA-1/design.md');
  context.store.createGate({
    id: 'g1', flowId: 'f', stepId: 'design', round: 1, itemId: context.store.getItemByFeatureCode('AA-1').id, status: 'pending',
    createdAt: new Date().toISOString(), artifact: 'docs/features/AA-1/design.md', artifactSnapshot: fs.readFileSync(file, 'utf8'),
  });
  let told = 0;
  t.mock.method(context.visionServer, 'scheduleBroadcast', () => { told += 1; });
  emit(path.join(features, 'BB-1/design.md'));
  await pause(200);
  assert.equal(told, 0, 'another document');
  write(file, '# AA\n\nnew text\n');
  emit(file);
  await pollUntil(() => told === 1, 'the change is told', { timeoutMs: 5000 });
  fs.rmSync(file);
  emit(file);
  await pollUntil(() => told === 2, 'the loss is told', { timeoutMs: 5000 });
  context.store.gates.get('g1').status = 'approved';
  emit(file);
  await pause(200);
  assert.equal(told, 2, 'a decided gate');
});

/** Replace fs.watch; the returned function reports a change to every watch over the file. */
function handFedEvents(t) {
  const watches = new Set();
  t.mock.method(fs, 'watch', (dir, { recursive }, listener) => {
    const watch = { dir, recursive, listener, on() {}, close() { watches.delete(watch); } };
    watches.add(watch);
    return watch;
  });
  return (file) => {
    for (const { dir, recursive, listener } of [...watches]) {
      const name = path.relative(dir, file);
      if (!name.startsWith('..') && (recursive || !name.includes(path.sep))) listener('change', name);
    }
  };
}

test('selecting the open workspace again sends the waiting updates once', async (t) => {
  const emit = handFedEvents(t);
  const { root, runtime, context, sent } = openWorkspace(t);
  const ideas = [];
  context.fileWatcher.onIdeaboxChanged = (message) => ideas.push(message.type);
  const files = ['docs/readme.md', 'docs/product/ideabox.md'];
  for (const file of files) {
    write(path.join(root, file), `final ${file}`);
    emit(path.join(root, file));
  }
  assert.deepEqual(sent, [], 'precondition: both updates are still waiting');
  assert.equal(runtime.switch(root), context);
  await pause(250);
  assert.deepEqual(sent.map((m) => [m.path, m.content]), files.map((file) => [file, `final ${file}`]));
  assert.deepEqual(ideas, ['ideaboxUpdated']);
});

test('switching to another workspace still drops the waiting updates', async (t) => {
  const emit = handFedEvents(t);
  const { dir, root, runtime, sent } = openWorkspace(t);
  const other = path.join(dir, 'b');
  write(path.join(other, '.compose/compose.json'), JSON.stringify({ workspaceId: 'b', capabilities: { stratum: false } }));
  write(path.join(root, 'docs/readme.md'), 'left behind');
  emit(path.join(root, 'docs/readme.md'));
  runtime.switch(other);
  await pause(250);
  assert.deepEqual(sent, []);
});

test('project file routes read and save ordinary files, and through links that stay in the project', async t => {
  const { FileWatcherServer } = await import('../server/file-watcher.js');
  const root = fs.mkdtempSync(path.join(tmpdir(), 'compose-file-routes-'));
  const app = express();
  app.use(express.json());
  const server = http.createServer(app);
  const watcher = new FileWatcherServer({ projectRoot: root });
  t.after(() => {
    watcher.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  watcher.attach(server, app, { watch: false });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/file';
  const save = name => fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: name, content: 'Example' }) });
  assert.equal((await save('note.md')).status, 200);
  assert.equal((await (await fetch(url + '?path=note.md')).json()).content, 'Example');
  fs.symlinkSync('note.md', path.join(root, 'alias'));
  fs.symlinkSync('.', path.join(root, 'folder'));
  for (const name of ['alias', 'folder/note.md']) {
    // Refusing every link was the fault A13-R1; links out of the project are in project-files.test.js.
    assert.equal((await save(name)).status, 200);
    assert.equal((await (await fetch(url + '?path=' + name)).json()).content, 'Example');
  }
});
