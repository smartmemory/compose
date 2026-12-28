/**
 * initiative-paths-routes.test.js (COMP-INITIATIVE-PATHS): GET /api/initiative-paths, the command line and which config
 * a workspace gets. Loopback listeners on port 0 only; every input is built in an mkdtemp folder.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { loadInitiativePaths } from '../lib/initiative-paths.js';
import { prepareProject, withProjectContext } from '../server/project-root.js';
import { attachInitiativePathsRoutes, INITIATIVE_PATHS_ROUTE } from '../server/initiative-paths-routes.js';
import { buildWorld, put, readWorld } from './fixtures/initiative-paths/build-world.js';

const CONFIG = 'status/initiative-graph.json';
const homes = [];
after(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));
function built(world) { const home = mkdtempSync(join(tmpdir(), 'initiative-route-')); homes.push(home); return buildWorld(home, world); }
const read = (b, paths) => loadInitiativePaths({ paths, env: b.env, log: () => {} });

const get = (port, headers = {}, search = '') => new Promise((done, fail) => {
  http.get({ host: '127.0.0.1', port, path: INITIATIVE_PATHS_ROUTE + search, headers }, (res) => {
    let body = ''; res.on('data', (c) => { body += c; }); res.on('end', () => done({ status: res.statusCode, headers: res.headers, body }));
  }).on('error', fail);
});
async function served(options, work) {
  const app = express(); const mounted = attachInitiativePathsRoutes(app, options);
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  try { return await work(server.address().port, mounted); } finally { await new Promise((done) => server.close(done)); }
}

test('the route answers on loopback, is never cached, and refuses another host', async () => {
  const b = built();
  await served({ env: b.env, deps: { paths: () => b.paths(), warn: () => {} } }, async (port) => {
    const ok = await get(port);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers['cache-control'], 'no-store');
    assert.equal(JSON.parse(ok.body).state, 'ready');
    assert.equal((await get(port, { host: 'evil.example' })).status, 403);
  });
});

test('remote mode has no such route', async () => {
  await served({ remote: true }, async (port, mounted) => {
    assert.equal(mounted, false);
    assert.equal((await get(port)).status, 404);
  });
});

test('a reading that throws is a 500 with a logged WARNING, never an empty reading', async () => {
  const said = [];
  await served({ deps: { paths: () => ({}), load: async () => { throw new Error('boom'); }, warn: (l) => said.push(l) } }, async (port) => {
    const res = await get(port);
    assert.equal(res.status, 500);
    assert.ok(!res.body.includes('boom'));
    assert.match(said.join(), /WARNING.*boom/);
  });
});

test('two requests for one workspace share a reading; another workspace gets its own', async () => {
  let root = '/a'; const asked = [];
  const load = async ({ paths }) => { asked.push(paths.targetRoot); await new Promise((r) => setTimeout(r, 40)); return { of: paths.targetRoot }; };
  await served({ deps: { paths: () => ({ targetRoot: root }), load } }, async (port) => {
    const first = [get(port), get(port)]; await new Promise((r) => setTimeout(r, 20)); root = '/b';
    const all = await Promise.all([...first, get(port)]);
    assert.deepEqual(all.map((r) => JSON.parse(r.body).of), ['/a', '/a', '/b']);
    assert.deepEqual(asked, ['/a', '/b']);
  });
});

test('the request decides the workspace: the mounted route reads the root its request is bound to', async () => {
  const b = built(); mkdirSync(join(b.home, 'work/gamma'), { recursive: true });
  const bound = Object.fromEntries(['work/alpha', 'work/gamma'].map((w) => [w, prepareProject(join(b.home, w))]));
  const app = express(); const inner = express.Router();
  app.use((req, res, next) => withProjectContext(bound[req.headers['x-work']], () => inner(req, res, next)));
  attachInitiativePathsRoutes(inner, { env: { ...b.env, COMPOSE_EFFORTS_OPS_ROOT: join(b.home, 'ops') } });
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  try {
    const [alpha, gamma] = await Promise.all(['work/alpha', 'work/gamma'].map((w) => get(server.address().port, { 'x-work': w })));
    assert.equal(JSON.parse(alpha.body).state, 'ready');
    assert.equal(JSON.parse(gamma.body).state, 'unconfigured');
    assert.ok(!gamma.body.includes('HARBOUR'));
  } finally { await new Promise((done) => server.close(done)); }
});

test('a project config is enough on its own: no ops install', async () => {
  const b = built(); const { trees: _unused, ...rest } = readWorld().home['ops/' + CONFIG];
  put(b.home, { 'work/alpha/.compose/initiative-graph.json': { ...rest, sources: [rest.sources[0]], trees: [{ name: 'Own', roots: ['HARBOUR-1'], targets: [{ name: 'Port', end: 'PORT-1' }] }], active_work: [] } });
  const doc = await read(b, b.paths('work/alpha', { opsRoot: null }));
  assert.equal(doc.state, 'ready');
  assert.equal(doc.config.origin, 'project');
  assert.deepEqual(doc.trees.map((t) => t.name), ['Own']);
});

test('the ops config is used only for a workspace it names; an unrelated one is told how to add its own', async () => {
  const b = built();
  assert.equal((await read(b, b.paths('work/beta'))).config.origin, 'ops');
  mkdirSync(join(b.home, 'work/gamma'), { recursive: true });
  const other = await read(b, b.paths('work/gamma'));
  assert.equal(other.state, 'unconfigured');
  assert.deepEqual([other.trees, Object.keys(other.entries), other.parity], [[], [], null]);
  assert.ok(!JSON.stringify(other).includes('HARBOUR'), 'nothing of the other workspace is sent');
});

test('no config anywhere is "unconfigured", not an error', async () => {
  const b = built();
  assert.equal((await read(b, b.paths('work/alpha', { opsRoot: null }))).state, 'unconfigured');
});

test('an invalid project config is named and never falls back to the ops one', async () => {
  const b = built();
  for (const [body, why] of [['{broken', /not JSON/], [{ sources: [], trees: 'none' }, /"sources" needs at least one source; "trees" must be a list/]]) {
    put(b.home, { 'work/alpha/.compose/initiative-graph.json': body });
    const doc = await read(b, b.paths());
    assert.equal(doc.state, 'invalid');
    assert.match(doc.config.error, why);
    assert.deepEqual(doc.trees, []);
  }
});

test('a config with no trees is "empty", and a broken ops config says that membership is unknown', async () => {
  const b = built(); const cfg = readWorld().home['ops/' + CONFIG];
  put(b.home, { ['ops/' + CONFIG]: { ...cfg, trees: [] } });
  assert.equal((await read(b, b.paths())).state, 'empty');
  put(b.home, { ['ops/' + CONFIG]: '{broken' });
  const doc = await read(b, b.paths());
  assert.equal(doc.state, 'unconfigured');
  assert.match(JSON.stringify(doc.warnings), /initiative-graph\.json/);
});

test('a relevant older run outside the efforts window is still read', async () => {
  const b = built(); const { utimesSync } = await import('node:fs'); const old = new Date('2020-01-01T00:00:00Z');
  for (const f of ['.stratum/ts/flows/mill-run-0001.json', '.claude/session-state/wave-claims/MILL-WAVE-1.json']) utimesSync(join(b.home, f), old, old);
  const doc = await read(b, b.paths());
  assert.equal(doc.entries['GRIND-1'].plan.state, 'DONE');
});

test('compose initiative-paths --json prints the same reading; anything else is a usage error', async () => {
  const b = built(); const bin = new URL('../bin/compose.js', import.meta.url).pathname;
  put(b.home, { 'work/alpha/.compose/compose.json': {} });
  const run = (...args) => new Promise((done) => execFile(process.execPath, [bin, 'initiative-paths', ...args], { cwd: join(b.home, 'work/alpha'), maxBuffer: 1 << 26, env: { ...b.env, NODE_ENV: 'test', COMPOSE_EFFORTS_OPS_ROOT: join(b.home, 'ops') } }, (e, out, err) => done({ code: e?.code ?? 0, out, err })));
  const ok = await run('--json');
  assert.equal(ok.code, 0, ok.err);
  const doc = JSON.parse(ok.out); const same = await read(b, b.paths());
  assert.deepEqual(doc.trees.map((t) => t.key), same.trees.map((t) => t.key));
  assert.equal((await run()).code, 2);
  assert.equal((await run('--json', '--ref=x')).code, 2);
});

test('hold the full answer across changes without substituting live data, another workspace or an expired reading', async () => {
  const b = built();
  let now = Date.now();
  let paths = b.paths();
  await served({ env: b.env, deps: { paths: () => paths, now: () => now, warn: () => {} } }, async (port) => {
    const live = await get(port);
    const doc = JSON.parse(live.body);
    assert.equal(doc.state, 'ready');
    assert.ok(doc.trees.some(t => t.targets.some(target => target.chains.length > 1)));
    assert.ok(doc.blockers.length);
    const revision = live.headers['x-compose-initiative-revision'];
    assert.match(revision, /^[a-f0-9]{32}$/);
    const readAt = (query = '?revision=' + revision) => get(port, {}, query);
    for (const q of ['?revision=', '?revision=head', '?revision=' + revision + '&revision=' + revision, '?root=elsewhere']) {
      assert.equal((await readAt(q)).status, 400);
    }
    put(b.home, { 'work/alpha/.compose/initiative-graph.json': '{bad config' });
    now += 1000;
    assert.equal(JSON.parse((await get(port)).body).state, 'invalid');
    const replay = await readAt();
    assert.equal(replay.status, 200);
    assert.equal(replay.headers['cache-control'], 'no-store');
    assert.equal(replay.headers['x-compose-initiative-revision'], revision);
    assert.equal(replay.body, live.body);
    paths = { ...paths, targetRoot: join(b.home, 'work/other') };
    assert.equal((await readAt()).status, 410);
    paths = b.paths();
    now += 3600001;
    assert.equal((await readAt()).status, 410);
  });
});
