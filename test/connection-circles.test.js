/** A link to itself and a circle of "blocks" are refused with the names of the items, and links need the write access (F-02). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { VisionStore } from '../server/vision-store.js';

async function room(t, { guardAuth = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'circles-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new VisionStore(dir);
  const [a, b, c] = ['Totals', 'Export', 'Reminder'].map((title) => store.createItem({ type: 'feature', title }).id);
  const app = express();
  app.use(express.json());
  attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: dir, capabilities: { guardAuth } });
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  t.after(() => server.close());
  const call = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/vision/connections${path}`, {
      method, headers: { 'content-type': 'application/json', connection: 'close' }, body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const link = (fromId, toId, type = 'blocks') => call('POST', '', { fromId, toId, type });
  const onDisk = () => JSON.parse(readFileSync(join(dir, 'vision-state.json'), 'utf8')).connections?.length ?? 0;
  return { store, a, b, c, link, call, onDisk };
}

test('a link to itself is refused by name, of every kind', async (t) => {
  const { a, link, onDisk } = await room(t);
  for (const type of ['blocks', 'informs']) {
    const res = await link(a, a, type);
    assert.equal(res.status, 400);
    assert.match(res.body.error, /"Totals" cannot be linked to itself/);
  }
  assert.equal(onDisk(), 0);
});

test('a circle of blocks is refused and names its items in order, other links stay possible', async (t) => {
  const { store, a, b, c, link, onDisk } = await room(t);
  assert.equal((await link(a, b)).status, 201);
  assert.equal((await link(b, c)).status, 201);
  const res = await link(c, a);
  assert.equal(res.status, 400);
  assert.match(res.body.error, /"Reminder" blocks "Totals" blocks "Export" blocks "Reminder"/);
  assert.match((await link(b, a)).body.error, /"Export" blocks "Totals" blocks "Export"/);
  assert.equal(onDisk(), 2);
  assert.equal((await link(a, c)).status, 201);
  assert.equal((await link(c, a, 'informs')).status, 201);
  assert.equal((await link(a, b)).status, 201, 'the same link again stays one link');
  assert.equal(onDisk(), 4);
  assert.doesNotThrow(() => store.createConnection({ fromId: c, toId: a, type: 'blocks', source: 'deps.yaml' }));
});

test('an item still called by its code is named by the title of its record', async (t) => {
  const { store, a, link } = await room(t);
  store.updateItem(a, { title: 'ED-1', featureCode: 'ED-1' });
  store.setItemRecord(a, { title: 'Totals per week', priority: null });
  const { error } = (await link(a, a)).body;
  assert.match(error, /"Totals per week" cannot be linked to itself/);
});

test('drawing and removing a link need the same access as an edit of an item', async (t) => {
  const { store, a, b, link, call } = await room(t, { guardAuth: true });
  const drawn = store.createConnection({ fromId: a, toId: b, type: 'blocks' });
  assert.ok([401, 403, 503].includes((await link(b, a, 'informs')).status));
  assert.ok([401, 403, 503].includes((await call('DELETE', `/${drawn.id}`)).status));
  assert.equal(store.connections.size, 1);
});
