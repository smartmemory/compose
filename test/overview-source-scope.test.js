import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { attachEffortsRoutes } from '../server/efforts-routes.js';
import { attachUnitRecordRoutes } from '../server/unit-record-routes.js';
import { withProjectContext } from '../server/project-root.js';
import { getWorkspaceId, setWorkspaceId } from '../src/lib/wsFetch.js';
import { readCite, readRecord, resetSourceReads } from '../src/components/first/shared/useSourceReads.js';

test('Overview follows the workspace for equal ledger and unit IDs, including late reads', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'test_overview_sources_'));
  const original = globalThis.fetch;
  const initial = getWorkspaceId();
  const app = express();
  const seen = [];
  const arrived = Promise.withResolvers();
  const release = Promise.withResolvers();
  let server;
  t.after(async () => {
    release.resolve();
    globalThis.fetch = original;
    setWorkspaceId(initial);
    resetSourceReads();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  for (const id of ['alpha', 'beta']) {
    const dir = join(root, id);
    const ledger = join(dir, '.compose/data/ledger-records');
    mkdirSync(ledger, { recursive: true });
    writeFileSync(join(ledger, '2026-12-20.jsonl'), ['same', 'slow'].map((key) =>
      JSON.stringify({ id: key, line: id + ' ' + key })).join('\n'));
    const queuesDir = join(dir, 'queues');
    mkdirSync(queuesDir);
    mkdirSync(join(dir, 'units', 'TEST-' + id.toUpperCase()), { recursive: true });
    const routes = express.Router();
    attachUnitRecordRoutes(routes, { sources: { queuesDir }, env: { COMPOSE_UNIT_RECORD_LAND_FILE: join(dir, 'land.tsv') } });
    app.use((req, res, next) => req.get('X-Compose-Workspace-Id') === id ? routes(req, res, next) : next());
  }
  app.use(async (req, res, next) => {
    const id = req.get('X-Compose-Workspace-Id');
    if (!['alpha', 'beta'].includes(id)) return res.sendStatus(400);
    seen.push(id);
    if (id === 'alpha' && req.query.c?.endsWith(':slow')) {
      arrived.resolve();
      await release.promise;
    }
    withProjectContext({ workspaceId: id, targetRoot: join(root, id) }, next);
  });
  attachEffortsRoutes(app, { env: { HOME: root, COMPOSE_EFFORTS_OPS_ROOT: root } });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  // Give Node the page origin. Both endpoint handlers and all reads use real HTTP.
  const base = 'http://127.0.0.1:' + server.address().port;
  globalThis.fetch = (url, opts) => original(new URL(url, base), opts);
  const cite = (key) => readCite('ledger:2026-12-20:' + key).then((r) => r.data?.text);
  await t.test('short-lived cache is local to the owner', async () => {
    setWorkspaceId('alpha');
    assert.equal(await cite('same'), 'alpha same');
    assert.equal(await cite('same'), 'alpha same');
    assert.deepEqual(seen, ['alpha']);
    setWorkspaceId('beta');
    assert.equal(await cite('same'), 'beta same');
  });
  await t.test('an unknown unit in one project can be present in another', async () => {
    setWorkspaceId('alpha');
    assert.match((await readRecord('TEST-BETA')).why, /unknown unit/);
    setWorkspaceId('beta');
    assert.equal((await readRecord('TEST-BETA')).data?.id, 'TEST-BETA');
  });
  await t.test('an earlier response cannot replace the active source', { timeout: 5000 }, async () => {
    setWorkspaceId('alpha');
    const slow = cite('slow');
    await arrived.promise;
    setWorkspaceId('beta');
    assert.equal(await cite('slow'), 'beta slow');
    release.resolve();
    await slow;
    assert.equal(await cite('slow'), 'beta slow');
  });
});

test('A13-F10: efforts read from another project\'s operations folder are marked, its own are not', async () => {
  const root = mkdtempSync(join(tmpdir(), 'efforts-elsewhere-'));
  const ops = join(root, 'alpha', 'ops');
  for (const dir of [join(ops, 'units'), join(ops, 'queues'), join(root, 'beta')]) mkdirSync(dir, { recursive: true });
  const app = express();
  app.use((req, res, next) => withProjectContext({ workspaceId: req.query.p, targetRoot: join(root, req.query.p) }, next));
  attachEffortsRoutes(app, { env: { HOME: root, COMPOSE_EFFORTS_OPS_ROOT: ops }, deps: { warn: () => {}, loadSeats: async () => ({ seats: [] }) } });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const read = async (p) => (await fetch(`http://127.0.0.1:${server.address().port}/api/efforts?p=${p}`)).json();
    assert.equal((await read('beta')).workElsewhere, true);
    assert.equal('workElsewhere' in (await read('alpha')), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});

test('a project with live operations names an item whose roadmap row and record disagree, and a failed comparison is not agreement', async () => {
  const root = mkdtempSync(join(tmpdir(), 'efforts-differ-'));
  const ops = join(root, 'ops'), record = join(root, 'docs/features/TEST-DIFF-1');
  for (const dir of [join(ops, 'units'), join(ops, 'queues'), record]) mkdirSync(dir, { recursive: true });
  const row = (status) => writeFileSync(join(root, 'ROADMAP.md'),
    '# Roadmap\n\n## Phase 1\n\n| # | Feature | Item | Status |\n|---|---|---|---|\n| 1 | TEST-DIFF-1 | Export totals | ' + status + ' |\n');
  writeFileSync(join(record, 'feature.json'), JSON.stringify({ code: 'TEST-DIFF-1', description: 'Export totals', status: 'IN_PROGRESS' }));
  row('PLANNED');
  const app = express(), warned = [];
  app.use((req, res, next) => withProjectContext({ workspaceId: 'own', targetRoot: root }, next));
  attachEffortsRoutes(app, { env: { HOME: root, COMPOSE_EFFORTS_OPS_ROOT: ops }, deps: { warn: (line) => warned.push(line), loadSeats: async () => ({ seats: [] }) } });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const read = async () => (await fetch(`http://127.0.0.1:${server.address().port}/api/efforts`)).json();
    const doc = await read();
    assert.deepEqual(doc.roadmapDiffers, { count: 1, rows: [{ code: 'TEST-DIFF-1', row: 'PLANNED', record: 'IN_PROGRESS' }] });
    assert.equal('projectWork' in doc, false, 'Monitor stays the page about live work');
    row('IN_PROGRESS'); // repaired by hand: the next reading says nothing
    assert.equal('roadmapDiffers' in await read(), false);
    rmSync(join(root, 'ROADMAP.md'));
    mkdirSync(join(root, 'ROADMAP.md')); // there, and cannot be read as a file
    assert.deepEqual((await read()).roadmapDiffers, { unavailable: true });
    assert.ok(warned.some((line) => line.includes('could not be compared')));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});
