import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { createWorkspaceMiddleware } from '../server/workspace-middleware.js';
import { setFeatureStatus } from '../lib/feature-writer.js';
import { reconcileProject } from '../lib/feature-reconciler.js';
import { VisionWriter } from '../lib/vision-writer.js';

function fixture(base, parent) {
  const root = join(base, parent, 'overlap');
  const feature = join(root, 'docs/features/TEST-PROJECTION-1');
  const data = join(root, '.compose/data');
  mkdirSync(feature, { recursive: true });
  mkdirSync(data, { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), '{}');
  writeFileSync(
    join(feature, 'feature.json'),
    JSON.stringify({ code: 'TEST-PROJECTION-1', status: 'PLANNED', description: 'example' }),
  );
  writeFileSync(join(feature, 'design.md'), '# Test\n');
  writeFileSync(
    join(root, 'ROADMAP.md'),
    '# R\n\n## Phase 1\n\n| # | Feature | Description | Status |\n|---|---|---|---|\n| 1 | TEST-PROJECTION-1 | example | PLANNED |\n',
  );
  const file = join(data, 'vision-state.json');
  writeFileSync(
    file,
    JSON.stringify({
      items: [
        {
          id: 'test-shared',
          title: parent,
          type: 'feature',
          status: 'planned',
          lifecycle: { featureCode: 'TEST-PROJECTION-1', currentPhase: 'explore_design' },
        },
      ],
      connections: [],
      gates: [],
    }),
  );
  return { root, file, data, status: () => JSON.parse(readFileSync(file)).items[0].status };
}

async function setup(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-projection-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const served = fixture(base, 'served'),
    other = fixture(base, 'other');
  const store = new VisionStore(served.data);
  const app = express();
  let bound = served;
  const calls = [];
  app.use(express.json());
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use(
    createWorkspaceMiddleware({ resolveKnownWorkspace: (id) => (id === 'overlap' ? { id, root: bound.root } : null) }),
  );
  app.get('/api/status', (_req, res) => res.json({ ok: true }));
  app.use((req, _res, next) => {
    calls.push([req.method, req.workspace.id]);
    next();
  });
  attachVisionRoutes(app, {
    store,
    projectRoot: served.root,
    capabilities: {},
    scheduleBroadcast() {},
    broadcastMessage() {},
  });
  const server = app.listen(0, '127.0.0.1');
  const prior = process.env.COMPOSE_PORT;
  t.after(async () => {
    if (prior === undefined) delete process.env.COMPOSE_PORT;
    else process.env.COMPOSE_PORT = prior;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  await once(server, 'listening');
  process.env.COMPOSE_PORT = String(server.address().port);
  return {
    served,
    other,
    store,
    calls,
    server,
    rebind: () => {
      bound = other;
    },
  };
}

test('status writer and reconciliation isolate two roots with the same workspace, feature and item IDs', async (t) => {
  const { served, other, store, calls } = await setup(t);
  const before = readFileSync(served.file);
  const beforeOther = readFileSync(other.file);
  const onlinePort = process.env.COMPOSE_PORT;
  await assert.rejects(VisionWriter.forProject(other.root).findFeatureItem('TEST-PROJECTION-1'), {
    code: 'WorkspaceRootMismatch',
  });
  assert.deepEqual(readFileSync(other.file), beforeOther);
  // Prove the direct path separately with an ephemeral, closed listener.
  const offline = express().listen(0, '127.0.0.1');
  await once(offline, 'listening');
  const offlinePort = String(offline.address().port);
  process.env.COMPOSE_PORT = offlinePort;
  await new Promise((resolve) => offline.close(resolve));
  await setFeatureStatus(other.root, { code: 'TEST-PROJECTION-1', status: 'IN_PROGRESS' });
  assert.equal(other.status(), 'in_progress');
  const state = JSON.parse(readFileSync(other.file));
  state.items[0].status = 'planned';
  writeFileSync(other.file, JSON.stringify(state));
  process.env.COMPOSE_PORT = onlinePort;
  const refused = await reconcileProject(other.root, { apply: true, classes: ['status_fj_vision'] });
  assert.equal(refused.applied[0].ok, false);
  assert.match(refused.applied[0].error, /WorkspaceRootMismatch/);
  assert.equal(other.status(), 'planned');
  process.env.COMPOSE_PORT = offlinePort;
  await reconcileProject(other.root, { apply: true, classes: ['status_fj_vision'] });
  process.env.COMPOSE_PORT = onlinePort;
  assert.equal(other.status(), 'in_progress');
  assert.deepEqual(calls, []);
  assert.deepEqual(readFileSync(served.file), before);
  assert.equal(store.items.get('test-shared').status, 'planned');
  await setFeatureStatus(served.root, { code: 'TEST-PROJECTION-1', status: 'IN_PROGRESS' });
  assert.equal(store.items.get('test-shared').status, 'in_progress');
  assert.equal(served.status(), 'in_progress');
  assert.ok(calls.some(([method]) => method === 'PATCH'));
  assert.ok(calls.every(([, id]) => id === 'overlap'));
});

test('server rejects a write if the workspace moved between probe and mutation', async (t) => {
  const { served, store, rebind } = await setup(t);
  const writer = VisionWriter.forProject(served.root);
  assert.equal(await writer._serverAvailable(), true);
  rebind();
  await assert.rejects(
    writer._fetch('/api/vision/items/test-shared', {
      method: 'PATCH',
      body: JSON.stringify({ status: 'in_progress' }),
    }),
    { status: 409 },
  );
  assert.equal(store.items.get('test-shared').status, 'planned');
});

test('a refusal never changes storage through a public read or write after rebinding', async (t) => {
  const { served, other, rebind, store } = await setup(t);
  const writer = VisionWriter.forProject(served.root);
  assert.equal((await writer.findFeatureItem('TEST-PROJECTION-1')).id, 'test-shared');
  rebind();
  const before = readFileSync(served.file);
  await assert.rejects(writer.findFeatureItem('TEST-PROJECTION-1'), { code: 'WorkspaceRootMismatch' });
  await assert.rejects(writer.updateItemStatus('test-shared', 'blocked'), { code: 'WorkspaceRootMismatch' });
  assert.deepEqual(readFileSync(served.file), before);
  assert.equal(store.items.get('test-shared').status, 'planned');
  assert.equal(other.status(), 'planned');
});

test('unregistered roots never fall through to disk while a server is running', async (t) => {
  const { other } = await setup(t);
  writeFileSync(join(other.root, '.compose/compose.json'), JSON.stringify({ workspaceId: 'not-registered' }));
  const before = readFileSync(other.file);
  const writer = VisionWriter.forProject(other.root);
  await assert.rejects(writer.updateItemStatus('test-shared', 'blocked'), { code: 'WorkspaceUnknown' });
  await assert.rejects(writer.findFeatureItem('TEST-PROJECTION-1'), { code: 'WorkspaceUnknown' });
  assert.deepEqual(readFileSync(other.file), before);
});

test('a writer cannot switch to direct mutation after a successful server read', async (t) => {
  const { served, store, server } = await setup(t);
  const writer = VisionWriter.forProject(served.root);
  assert.equal((await writer.findFeatureItem('TEST-PROJECTION-1')).id, 'test-shared');
  const before = readFileSync(served.file);
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await assert.rejects(writer.updateItemStatus('test-shared', 'blocked'));
  assert.equal(store.items.get('test-shared').status, 'planned');
  assert.deepEqual(readFileSync(served.file), before);
});
