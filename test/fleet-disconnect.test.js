/** A disconnected client must stop the progress loop even with a reader still active. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { attachFleetRoutes } from '../server/fleet-routes.js';
import { sendFleetReading } from '../server/fleet-progress.js';
import { createNotifyStateStore } from '../server/notify-state-routes.js';

test('a disconnected reader stops before reading the queue or notification file', { timeout: 75_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'test-fleet-disconnect-'));
  const release = join(dir, 'finish');
  const env = {
    HOME: dir, PATH: process.env.PATH, COMPOSE_FLEET_PYTHON: process.execPath,
    COMPOSE_FLEET_SM_STATUS: join(process.cwd(), 'test/fixtures/fleet/sm-status.mjs'),
    COMPOSE_FLEET_STRATUM_BIN: join(process.cwd(), 'test/fixtures/fleet/stratum.mjs'),
    COMPOSE_FLEET_DETACHED_DIR: dir, COMPOSE_FLEET_WORKTREES_DIR: dir, FLEET_FIXTURE_RELEASE: release,
  };
  const app = express();
  const caches = attachFleetRoutes(app, { env, warn: () => {}, timeoutMs: { stratum: 5000, sm_status: 8000 } });
  const store = createNotifyStateStore({ file: join(dir, 'notify.json') });
  const entered = Promise.withResolvers();
  const finished = Promise.withResolvers();
  let reads = 0;
  app.get('/stream', (req, res) => {
    const reading = sendFleetReading(req, res, {
      caches, visit: { waitForRefresh: false }, now: Date.now, jobFacts: jobs => jobs,
      notifyStore: { get() { reads++; return store.get(); } },
    });
    entered.resolve();
    reading.then(finished.resolve, finished.reject);
  });
  const server = app.listen(0, '127.0.0.1');
  const ctrl = new AbortController();
  try {
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port + '/stream';
    const response = fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/x-ndjson' } });
    await entered.promise;
    ctrl.abort();
    await assert.rejects(response, { name: 'AbortError' });
    await finished.promise;
    assert.equal(caches.sm_status.spawning, true);
    assert.equal(reads, 0);
  } finally {
    ctrl.abort();
    writeFileSync(release, 'ready');
    server.closeAllConnections();
    server.close();
    await Promise.all(Object.values(caches).filter(cache => cache.spawning).map(cache => cache.get()));
    rmSync(dir, { recursive: true, force: true });
  }
});
