/**
 * F-12b: a paired phone may promote an idea of an enrolled project, like every other change it may make. Who is not
 * paired (no key, a wrong one, access ended) stays out of both doors, and no other door is opened with it.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { attachIdeaboxRoutes } from '../server/ideabox-routes.js';
import { attachRoadmapChanges } from '../server/roadmap-changes.js';
import { createAuthStore } from '../server/auth-store.js';
import { configureAuthStore } from '../server/security.js';
import { ideaPromotionRequests } from '../src/components/shared/ideaPromotionRequests.js';

const KEY = 'key-of-the-computer';
const DOORS = ['/api/ideabox/ideas/IDEA-1/promote/preview', '/api/ideabox/ideas/IDEA-1/promote'];
let root, server, base, paired, ended, oldKey;

const post = async (path, headers = {}, body = { featureCode: 'RD-9', digest: 'x' }) => {
  const res = await fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close', 'X-Compose-Workspace-Id': 'desk', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const phone = (jwt) => ({ Authorization: `Bearer ${jwt}` });

before(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'promote-phone-')));
  mkdirSync(join(root, '.compose'), { recursive: true });
  writeFileSync(join(root, '.compose/roadmap-portfolio.json'), '{"version":1}');
  oldKey = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = KEY;
  const store = createAuthStore(join(root, 'auth'));
  configureAuthStore(store);
  const pair = (name) => store.consumePairingCode(store.createPairingCode().code, { name });
  paired = pair('Phone').access_token;
  const gone = pair('Old phone');
  ended = gone.access_token;
  store.revokeDevice(gone.device.id);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.workspace = { id: 'desk', root }; next(); });
  attachIdeaboxRoutes(app, { getProjectRoot: () => root, broadcastMessage: () => {} });
  attachRoadmapChanges(app);
  server = await new Promise((done) => { const s = createServer(app).listen(0, '127.0.0.1', () => done(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  configureAuthStore(null);
  if (oldKey === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = oldKey;
  await new Promise((done) => server.close(done));
  rmSync(root, { recursive: true, force: true });
});

describe('promoting an idea of an enrolled project', () => {
  it('a paired phone and the computer pass the door', async () => {
    for (const door of DOORS) {
      for (const who of [phone(paired), { 'x-compose-token': KEY }]) {
        const { status } = await post(door, who);
        assert.ok(![401, 403, 503].includes(status), `${door} answered ${status}`);
      }
    }
  });
  it('without a pairing, with a wrong one or an ended one nobody passes', async () => {
    for (const door of DOORS) {
      for (const who of [{}, phone(ended), phone(`${paired}x`), { 'x-compose-token': 'wrong' }]) assert.equal((await post(door, who)).status, 401);
    }
  });
  it('a phone still has to name the project it looks at', async () => {
    for (const door of DOORS) assert.equal((await post(door, { ...phone(paired), 'X-Compose-Workspace-Id': 'other' })).status, 409);
  });
  it('the doors that only the computer may use stay closed to a paired phone', async () => {
    assert.equal((await post('/api/roadmap/preview', phone(paired))).status, 401);
  });
});

describe('what a refused person reads', () => {
  const failing = (status, message) => ideaPromotionRequests(async () => { throw Object.assign(new Error(message), { status }); }, async () => {});
  it('says that this device may not change the project and what to do; another failure keeps its reason', async () => {
    for (const status of [401, 403]) {
      await assert.rejects(failing(status, 'Unauthorized').previewPromotion('IDEA-1', 'RD-9'), (e) => /This device may not change the project.*pair it again/.test(e.message) && !/Unauthorized/.test(e.message));
      await assert.rejects(failing(status, 'Unauthorized').promoteIdea('IDEA-1', 'RD-9', 'x'), /nothing was promoted/);
    }
    await assert.rejects(failing(409, 'This feature exists.').promoteIdea('IDEA-1', 'RD-9', 'x'), /^Error: This feature exists\.$/);
  });
});
