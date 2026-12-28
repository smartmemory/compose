/**
 * pressure-test-command.test.js: the command in the prompt of a pressure test works in a project of an installed Compose, and
 * the question it writes says which wording of the item it was made for (F-08, F-09).
 * A stand-in for `claude` runs the command as a shell would. No real agent is started.
 */
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { attachAgentSpawnRoutes } from '../server/agent-spawn.js';
import { pollUntil } from './helpers/poll-until.js';

let root, store, server, base, savedPath, seen;
const COMMAND = (item, mark) => `node "$COMPOSE_TRACK" create "Is cheap always right?" --type question --phase vision --description "why" --connects-to ${item.id}:contradicts --revision ${mark}`;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'pressure-'));
  mkdirSync(join(root, '.compose', 'data'), { recursive: true });
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'bin', 'claude'), '#!/bin/sh\n/bin/sh -c "$2"\n');
  chmodSync(join(root, 'bin', 'claude'), 0o755);
  savedPath = process.env.PATH;
  process.env.PATH = [join(root, 'bin'), dirname(process.execPath), savedPath].join(delimiter);
  store = new VisionStore(join(root, '.compose', 'data'));
  seen = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { seen.push(req.headers['x-compose-workspace-id']); next(); });
  attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: root });
  attachAgentSpawnRoutes(app, { projectRoot: root, broadcastMessage() {}, requireSensitiveToken: (_req, _res, next) => next() });
  server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
afterEach(() => { process.env.PATH = savedPath; server.close(); rmSync(root, { recursive: true, force: true }); });

const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
async function run(prompt) {
  const { agentId } = await post('/api/agent/spawn', { prompt });
  let agent;
  await pollUntil(async () => { agent = await fetch(`${base}/api/agent/${agentId}`).then((r) => r.json()); return agent.status !== 'running'; });
  return agent;
}

test('the command runs in a project without any script of Compose, and the question is linked to the item', async () => {
  const item = store.createItem({ type: 'feature', title: 'Show the cheapest offer' });
  assert.equal(existsSync(join(root, 'scripts')), false);
  const agent = await run(COMMAND(item, '0123456789abcdef'));
  assert.equal(agent.exitCode, 0, agent.stderr);
  const [link] = store.connections.values();
  assert.equal(link.toId, item.id);
  assert.equal(link.revision, '0123456789abcdef');
  assert.equal(store.items.get(link.fromId).title, 'Is cheap always right?');
  assert.ok(seen.some(Boolean), 'the command names its project');
});

test('the prompt of the page is that command', () => {
  const page = readFileSync(new URL('../src/components/vision/ChallengeModal.jsx', import.meta.url), 'utf8');
  assert.match(page, /node "\$COMPOSE_TRACK" create/);
  assert.doesNotMatch(page, /scripts\/vision-track/);
});

test('a question put on an item by hand gets the wording of that moment, whichever way it is drawn', async () => {
  const { itemRevision } = await import('../lib/item-record.js');
  const item = store.createItem({ type: 'feature', title: 'Show the cheapest offer' });
  const asked = store.createItem({ type: 'question', title: 'Why?' });
  const one = await post('/api/vision/connections', { fromId: asked.id, toId: item.id, type: 'contradicts' });
  const two = await post('/api/vision/connections', { fromId: item.id, toId: asked.id, type: 'contradicts', revision: '<b>' });
  assert.deepEqual([one.revision, two.revision], [itemRevision(item), itemRevision(item)]);
  store.updateItem(item.id, { status: 'in_progress' });
  assert.equal(itemRevision(store.items.get(item.id)), one.revision);
  store.updateItem(item.id, { description: 'Only in the north' });
  assert.notEqual(itemRevision(store.items.get(item.id)), one.revision);
  assert.equal((await post('/api/vision/connections', { fromId: asked.id, toId: item.id, type: 'informs' })).revision, undefined);
});

test('a link that cannot be made is refused before anything is written', async () => {
  const item = store.createItem({ type: 'feature', title: 'Show the cheapest offer' });
  const agent = await run(COMMAND(item, '0123456789abcdef').replace(':contradicts', ':doubts'));
  assert.equal(agent.exitCode, 1);
  assert.equal(store.items.size, 1);
});
