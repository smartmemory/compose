/**
 * item-revision.test.js: the item list says whose it is, how new it is and whether it is whole (A01-N3), and an edit made
 * from an old state of an item is refused with a way on (A01-N7).
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { deriveId } from '../lib/discover-workspaces.js';

let root, store, server, item;
const call = async (method, path, body) => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method, headers: { 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json() };
};

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'item-rev-'));
  mkdirSync(join(root, 'data'));
  store = new VisionStore(join(root, 'data'));
  item = store.createItem({ type: 'task', title: 'first', group: 'A' });
  store.createItem({ type: 'task', title: 'second', group: 'B' });
  const app = express();
  app.use(express.json());
  attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: root });
  await new Promise((done) => { server = app.listen(0, '127.0.0.1', done); });
});
afterEach(() => { server.close(); rmSync(root, { recursive: true, force: true }); });

describe('the item list', () => {
  const read = async (query = '') => (await call('GET', `/api/vision/items${query}`)).body;

  test('names its project and a revision that grows with every change and stays without one', async () => {
    const first = await read(), same = await read();
    assert.equal(first.workspaceId, deriveId({ root }).id);
    assert.deepEqual(first.revision, same.revision);
    store.updateItem(item.id, { title: 'changed' });
    const next = await read();
    assert.equal(next.revision.run, first.revision.run);
    assert.ok(next.revision.number > first.revision.number);
  });

  test('says when it is a part, and of how many', async () => {
    assert.equal((await read()).part, null);
    assert.deepEqual((await read('?group=A')).part, { group: 'A', of: 2 });
  });

  test('says when it is an old copy: a command changed the file, or the file could not be read', async () => {
    assert.equal((await read()).stale, null);
    const file = join(root, 'data', 'vision-state.json');
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    saved.items[0].title = 'by a command';
    writeFileSync(file, JSON.stringify(saved));
    assert.match((await read()).stale, /changed/);
    store.updateItem(saved.items[1].id, { title: 'any save takes it in' });
    assert.equal((await read()).stale, null);
    store.loadError = new Error('x');
    assert.match((await read()).stale, /could not be read/);
  });
});

describe('an edit from an old state', () => {
  const patch = (body) => call('PATCH', `/api/vision/items/${item.id}`, body);

  test('is refused, the first edit stays, and the answer has the item to go on from', async () => {
    assert.equal((await patch({ title: 'mine', was: { title: 'first' } })).status, 200);
    const late = await patch({ title: 'theirs', was: { title: 'first' } });
    assert.equal(late.status, 409);
    assert.equal(late.body.code, 'ItemChanged');
    assert.match(late.body.error, /title/);
    assert.equal(late.body.item.title, 'mine');
    assert.equal(store.items.get(item.id).title, 'mine');
    assert.equal((await patch({ title: 'theirs', was: { title: late.body.item.title } })).status, 200, 'the way on works');
  });

  test('of another field, the same edit twice, and a caller that names no old state all go through', async () => {
    await patch({ title: 'mine', was: { title: 'first' } });
    assert.equal((await patch({ status: 'ready', was: { status: 'planned' } })).status, 200);
    assert.equal((await patch({ title: 'mine', was: { title: 'first' } })).status, 200);
    assert.equal((await patch({ title: 'a program' })).status, 200);
    assert.equal(store.items.get(item.id).was, undefined);
  });
});
