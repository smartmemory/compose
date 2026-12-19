import test from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { once } from 'node:events';
import { WorkspaceRuntime } from '../server/workspace-runtime.js';
import { createWorkspaceMiddleware } from '../server/workspace-middleware.js';
import { getTargetRoot } from '../server/project-root.js';
import { attachReader } from '../server/roadmap-reader.js';
import { attachRoadmapMapRoutes } from '../server/roadmap-map-routes.js';

// Run in its own Node test file. A workspace switch changes the process default.
test('combined Map reads keep identical feature codes bound to the originating workspace', async (t) => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_runtime_')));

  const app = express(),
    server = http.createServer(app),
    runtime = new WorkspaceRuntime(server);
  const resolveKnownWorkspace = (id) => runtime.resolveKnownWorkspace(id);
  const names = ['test_parent', 'test_left', 'test_right'];
  t.after(async () => {
    runtime.close();
    server.closeAllConnections();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    rmSync(tmp, { recursive: true, force: true });
  });
  for (const id of names) {
    const base = tmp + '/' + id;
    mkdirSync(base + '/.compose', { recursive: true });
    writeFileSync(
      base + '/.compose/compose.json',
      JSON.stringify({ workspaceId: id, capabilities: { stratum: false } }),
    );
    const code = id === names[0] ? 'JOIN-1' : 'MATCH-1';
    if (id === names[0])
      writeFileSync(
        base + '/.compose/roadmap.json',
        JSON.stringify({ workspaces: names.slice(1).map((id) => ({ id })), integrationItems: [code] }),
      );
    const dir = base + '/docs/features/' + code;
    mkdirSync(dir, { recursive: true });
    writeFileSync(dir + '/feature.json', JSON.stringify({ code, status: 'PLANNED', description: id, phase: 'Build' }));
    writeFileSync(dir + '/plan.md', 'Plan for ' + id);
    runtime.switch(base);
  }
  app.use(createWorkspaceMiddleware({ resolveKnownWorkspace }));
  app.use((req, res, next) => runtime.handle(req, res, next));
  attachRoadmapMapRoutes(app, { getRoot: getTargetRoot });
  attachReader(app, { resolveKnownWorkspace });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const get = async (id, path, status = 200) => {
    const url = 'http://127.0.0.1:' + server.address().port + '/api/roadmap/' + path;
    const r = await fetch(url, { headers: { 'X-Compose-Workspace-Id': id } });
    const body = await r.json();
    assert.equal(r.status, status, id + ' ' + path + ' ' + JSON.stringify(body).slice(0, 80));
    return body;
  };
  const cuts = await Promise.all(names.map(async (id) => (await get(id, 'reader')).cut));
  const graph = await get(names[0], 'reader/composition?cut=' + cuts[0]);
  assert.equal(graph.workspaces[0].rollup.total, 3);
  const plan = (q) => 'map/entry?part=plan&id=MATCH-1&cut=' + q;
  await Promise.all(
    [1, 2].map(async (i) => {
      const body = await get(names[i], plan(cuts[i]));
      assert.equal(body.plan.text, 'Plan for ' + names[i]);
      await get(names[i], plan(cuts[3 - i]), 409);
    }),
  );
  assert.equal(getTargetRoot(), tmp + '/' + names[2]);
});
