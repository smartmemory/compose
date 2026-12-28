import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { createAuthStore } from '../server/auth-store.js';
import { attachAuthRoutes } from '../server/auth-routes.js';
import { requireSensitiveToken } from '../server/security.js';
import { getTargetRoot } from '../server/project-root.js';
import { createAuthGate } from '../server/auth-middleware.js';
import { WorkspaceRuntime } from '../server/workspace-runtime.js';
import { attachWorkspaceRoutes } from '../server/workspace-routes.js';
import { createWorkspaceMiddleware } from '../server/workspace-middleware.js';

test('a phone stays with its own project when the computer switches to another project', async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'compose-paired-project-')));
  const alpha = join(dir, 'alpha'), beta = join(dir, 'beta');
  for (const [root, id] of [[alpha, 'alpha'], [beta, 'beta']]) {
    mkdirSync(join(root, '.compose', 'data'), { recursive: true });
    writeFileSync(join(root, '.compose', 'compose.json'), JSON.stringify({ workspaceId: id, capabilities: { stratum: false } }));
    writeFileSync(join(root, 'note.md'), id);
  }
  const app = express();
  const server = http.createServer(app);
  const workspaces = new WorkspaceRuntime(server);
  const saved = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = 'test-paired-desktop';
  t.after(async () => {
    for (const context of workspaces.contexts.values()) { context.fileWatcher.close(); context.visionServer.close(); }
    if (server.listening) await new Promise((done) => { server.close(done); server.closeAllConnections(); });
    if (saved === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = saved;
    rmSync(dir, { recursive: true, force: true });
  });
  const store = createAuthStore(join(alpha, '.compose', 'data'));
  const phone = store.consumePairingCode(store.createPairingCode().code, { name: 'device', user_agent: 'test' });
  app.use(express.json());
  attachAuthRoutes(app, { store, requireSensitive: requireSensitiveToken, pairingProjectActive: () => getTargetRoot() === alpha });
  app.use(createAuthGate({ store, allowlist: [], streamPaths: [] }));
  workspaces.switch(alpha);
  app.use(createWorkspaceMiddleware({ pairedRoot: alpha, resolveKnownWorkspace: (id) => workspaces.resolveKnownWorkspace(id) }));
  attachWorkspaceRoutes(app, { serves: (id) => Boolean(workspaces.resolveKnownWorkspace(id)) });
  app.use((req, res, next) => workspaces.handle(req, res, next));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const ask = async (route, { desktop = false, project, body } = {}) => {
    const headers = desktop ? { 'x-compose-token': process.env.COMPOSE_API_TOKEN } : { authorization: 'Bearer ' + phone.access_token };
    if (project) headers['x-compose-workspace-id'] = project;
    const response = await fetch('http://127.0.0.1:' + server.address().port + route, {
      method: ['/api/project/switch', '/api/auth/pair/init'].includes(route) ? 'POST' : body ? 'PUT' : 'GET',
      headers: { ...headers, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await ask('/api/workspace')).body.id, 'alpha');
  assert.equal((await ask('/api/auth/pair/init', { desktop: true })).status, 200);
  workspaces.switch(beta);
  assert.equal((await ask('/api/auth/pair/init', { desktop: true })).body.code, 'PairingProjectChanged');
  assert.equal((await ask('/api/workspace', { desktop: true })).body.id, 'beta');
  assert.equal((await ask('/api/workspace')).body.id, 'alpha');
  assert.equal((await ask('/api/file?path=note.md')).body.content, 'alpha');
  assert.equal((await ask('/api/file?path=note.md', { project: 'alpha' })).body.content, 'alpha');
  assert.equal((await ask('/api/file?path=note.md', { desktop: true })).body.content, 'beta');
  assert.equal((await ask('/api/file', { body: { path: 'note.md', content: 'saved in alpha' } })).status, 200);
  assert.equal(readFileSync(join(alpha, 'note.md'), 'utf8'), 'saved in alpha');
  assert.equal(readFileSync(join(beta, 'note.md'), 'utf8'), 'beta');
  assert.equal((await ask('/api/file?path=note.md', { project: 'beta' })).status, 403);
  assert.equal((await ask('/api/project/switch', { body: { path: beta } })).status, 403);
  const config = join(alpha, '.compose/compose.json');
  const original = readFileSync(config);
  writeFileSync(config, '{');
  const bad = await ask('/api/workspace', { project: 'alpha' });
  assert.equal(bad.status, 503);
  assert.equal(bad.body.code, 'InvalidProjectConfig');
  assert.match(bad.body.error, /compose\.json/);
  assert.equal(bad.body.error.includes(dir), false);
  assert.equal((await ask('/api/workspace', { desktop: true })).body.id, 'beta');
  writeFileSync(config, original);
  assert.equal((await ask('/api/workspace')).body.id, 'alpha');
});
