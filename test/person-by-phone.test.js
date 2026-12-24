/**
 * person-by-phone.test.js: what a paired phone writes is kept under the phone's name, never under the account of the
 * computer Compose runs on (COMP-V2-ACCEPTANCE-FIXES-1). Real gate, routes and stores.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { createAuthGate } from '../server/auth-middleware.js';
import { DesignSessionManager } from '../server/design-session.js';
import { attachDesignRoutes } from '../server/design-routes.js';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';

process.env.NODE_ENV = 'test';
process.env.USER = 'dana';
process.env.COMPOSE_API_TOKEN = 'own-key';
const PHONE = { Authorization: 'Bearer phone' };
const COMPUTER = { 'x-compose-token': 'own-key' };
let root; let server; let store; let manager; let item;

async function post(who, path, body) {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...who }, body: JSON.stringify(body) });
  assert.ok(res.ok, `${path}: ${res.status}`);
  return res.json();
}

before(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'by-phone-')));
  const data = join(root, '.compose', 'data');
  mkdirSync(join(root, 'docs/features/PH-1'), { recursive: true });
  writeFileSync(join(root, 'docs/features/PH-1/feature.json'), '{"code":"PH-1"}');
  store = new VisionStore(data);
  manager = new DesignSessionManager(data);
  const app = express();
  app.use(express.json());
  app.use(createAuthGate({ store: { verifyAccessToken: () => ({ ok: true, device_id: 'd', name: 'Kim' }) }, allowlist: [] }));
  attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: root });
  attachDesignRoutes(app, { getSessionManager: () => manager, getProjectRoot: () => root });
  server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  item = store.createItem({ type: 'feature', title: 'Phone' });
  await post(COMPUTER, `vision/items/${item.id}/lifecycle/start`, { featureCode: 'PH-1' });
});
after(async () => {
  await new Promise((done) => { server.close(done); server.closeAllConnections(); });
  rmSync(root, { recursive: true, force: true });
});

test('a question closed on a phone', async () => {
  const close = async (who, more) => {
    const { loop } = await post(COMPUTER, `vision/items/${item.id}/loops`, { kind: 'open_question', summary: 'Which one?' });
    return (await post(who, `vision/items/${item.id}/loops/${loop.id}/resolve`, { note: 'checked', ...more })).loop.resolution.resolved_by;
  };
  assert.equal(await close(PHONE), 'Kim (phone)');
  assert.equal(await close(PHONE, { resolved_by: 'dana' }), 'dana (name not verified)');
  assert.equal(await close(COMPUTER), 'dana');
});

test('a design message written on a phone', async () => {
  const at = { scope: 'feature', featureCode: 'PH-1' };
  await post(COMPUTER, 'design/start', at);
  await post(PHONE, 'design/message', { ...at, type: 'text', content: 'From the train' });
  await post(COMPUTER, 'design/message', { ...at, type: 'text', content: 'At the desk' });
  assert.deepEqual(manager.getSession('feature', 'PH-1').messages.map((m) => m.author.name), ['Kim (phone)', 'dana']);
});
