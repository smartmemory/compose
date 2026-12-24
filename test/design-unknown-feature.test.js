/** A05 F5: a design is not started for a feature that does not exist. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { DesignSessionManager } from '../server/design-session.js';
import { attachDesignRoutes } from '../server/design-routes.js';

const root = mkdtempSync(join(tmpdir(), 'design-feature-'));
let server, base, manager;
before(async () => {
  mkdirSync(join(root, 'docs/features/RD-4'), { recursive: true });
  writeFileSync(join(root, 'docs/features/RD-4/feature.json'), JSON.stringify({ code: 'RD-4', description: 'Four', status: 'PLANNED' }));
  mkdirSync(join(root, 'docs/features/RD-5'));
  writeFileSync(join(root, 'docs/features/RD-5/design.md'), '# Five\n');
  writeFileSync(join(root, 'ROADMAP.md'), '# Roadmap\n\n## Phase 1: Start — PLANNED\n\n| # | Feature | Item | Status |\n|---|---|---|---|\n| 1 | RD-7 | Seven | PLANNED |\n');
  manager = new DesignSessionManager(join(root, 'data'));
  const app = express();
  app.use(express.json());
  attachDesignRoutes(app, { getSessionManager: () => manager, getProjectRoot: () => root });
  await new Promise((res) => { server = app.listen(0, '127.0.0.1', res); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  manager.destroy();
  server.closeAllConnections?.();
  await new Promise((res) => server.close(res));
  rmSync(root, { recursive: true, force: true });
});
const start = async (featureCode) => {
  const res = await fetch(base + '/api/design/start', {
    method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ scope: 'feature', featureCode }),
  });
  return { status: res.status, body: await res.json() };
};

test('a code no record, folder or roadmap knows is refused and leaves no design', async () => {
  for (const code of ['RD-99', 'NOSUCHTHING', 'RD', 'rd-4']) {
    const { status, body } = await start(code);
    assert.equal(status, 404, code);
    assert.match(body.error, new RegExp(`${code} is not a feature of this project`));
    assert.equal(manager.getSession('feature', code), null);
  }
});

test('a feature with a record, and one with only a folder, can be designed', async () => {
  assert.equal((await start('RD-4')).status, 200);
  assert.equal((await start('RD-5')).status, 200);
});

test('a feature that stands only on the roadmap can be designed', async () => {
  assert.equal((await start('RD-7')).status, 200);
});
