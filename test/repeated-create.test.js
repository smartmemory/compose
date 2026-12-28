// A create sent again with the same key (a lost answer, a second click) answers with the first record (A01-N4).
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { attachFeatureScaffoldRoutes } from '../server/feature-scaffold-routes.js';
import { SchemaValidator } from '../server/schema-validator.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { VisionStore } from '../server/vision-store.js';

const PASS = 'repeated-create-test';
let root, data, server, before;

/** A server over what is on disk, as after a restart. */
async function start() {
  const app = express();
  app.use(express.json());
  const store = new VisionStore(data);
  attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: root });
  attachFeatureScaffoldRoutes(app, { getProjectRoot: () => root });
  server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  return store;
}
const stop = () => new Promise((done) => { server.closeAllConnections(); server.close(done); });

async function post(path, body, headers = {}) {
  const answer = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-compose-token': PASS, ...headers }, body: JSON.stringify(body),
  });
  return { status: answer.status, body: await answer.json() };
}

beforeEach(() => {
  before = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = PASS;
  root = mkdtempSync(join(tmpdir(), 'repeated-create-'));
  data = join(root, '.compose', 'data');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(root, '.compose', 'compose.json'), '{}');
});
afterEach(async () => {
  await stop();
  if (before === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = before;
  rmSync(root, { recursive: true, force: true });
});

test('one creation key makes one item, also after a restart, and refuses other content', async () => {
  let store = await start();
  const key = 'req-1';
  const body = { type: 'task', title: 'Try once', group: 'KEYS', creationKey: key, idempotencyKey: key, clientRequestId: key };

  const first = await post('/api/vision/items', body);
  const again = await post('/api/vision/items', body);
  assert.equal(first.status, 201);
  assert.equal(again.status, 200);
  assert.equal(again.body.id, first.body.id);
  assert.equal(store.items.size, 1);

  const other = await post('/api/vision/items', { ...body, title: 'Something else' });
  assert.equal(other.status, 409);
  assert.match(other.body.error, /new key/);
  assert.equal(other.body.code, 'RequestKeyUsed');
  assert.equal(store.items.size, 1);

  await stop();
  store = await start();
  assert.equal((await post('/api/vision/items', { type: 'task', title: 'Try once', group: 'KEYS' }, { 'Idempotency-Key': key })).body.id, first.body.id);
  assert.equal(store.items.size, 1);

  assert.equal((await post('/api/vision/items', { ...body, clientRequestId: 'req-2' })).status, 400, 'two different keys in one request');
  assert.equal((await post('/api/vision/items', { type: 'task', title: 'No key' })).status, 201);
  assert.equal((await post('/api/vision/items', { type: 'task', title: 'No key' })).status, 201);
  assert.equal(store.items.size, 3, 'without a key every create is its own');
});

test('one creation key asks one question on an item', async () => {
  const store = await start();
  const item = store.createItem({ type: 'feature', title: 'Loops' });
  store.updateLifecycle(item.id, { currentPhase: 'explore_design', featureCode: 'KEY-1', history: [] });
  const url = `/api/vision/items/${item.id}/loops`;
  const body = { kind: 'open_question', summary: 'Which one?', requestKey: 'ask-1' };

  const first = await post(url, body);
  const again = await post(url, body);
  assert.equal(first.status, 201);
  assert.equal(again.status, 200);
  assert.equal(again.body.loop.id, first.body.loop.id);
  assert.equal((await post(url, { ...body, summary: 'Another?' })).status, 409);
  assert.equal(store.items.get(item.id).lifecycle.lifecycle_ext.open_loops.length, 1);
  assert.deepEqual(new SchemaValidator().validate('OpenLoop', first.body.loop).errors ?? [], []);
});

test('one creation key adds one feature to the roadmap', async () => {
  await start();
  const body = { code: 'KEY-2', description: 'Add it once', requestKey: 'add-1' };

  const first = await post('/api/features/scaffold', body);
  const again = await post('/api/features/scaffold', body);
  assert.equal(first.status, 200);
  assert.deepEqual(again, first);
  assert.equal((await post('/api/features/scaffold', { ...body, code: 'KEY-3' })).status, 409);
  assert.equal(readFileSync(join(root, 'ROADMAP.md'), 'utf8').includes('KEY-3'), false);
});
