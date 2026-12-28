/**
 * COMPOSE-CADENCE-TAB-1: /api/cadence-ui mount. Real sibling handler on the package's own fixture roots
 * (`cadence/ui/tests/fixtures`, read-only), a fake command runner, loopback ephemeral port. One row table.
 */
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { attachCadenceUiRoutes } from '../server/cadence-ui-routes.js';
import { resolveCadenceServer, resolveCadenceUiDir } from '../lib/cadence-ui-link.js';
import { packCadenceServer } from '../scripts/cadence-server.mjs';

const uiDir = resolveCadenceUiDir();
const FIX = uiDir ? join(uiDir, 'tests', 'fixtures') : null;
const BY_SCRIPT = { 'usage_watch.py': 'usage', 'jobs.py': 'jobs', 'owner_queue.py': 'owner' };

async function withApp(opts, fn) {
  const app = express();
  const mounted = await attachCadenceUiRoutes(app, opts);
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try { await fn(`http://127.0.0.1:${server.address().port}`, mounted, server.address().port); } finally { server.close(); }
}

// Raw path: fetch() would normalise `..` away before it reaches the server.
function rawGet(port, path) {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => { res.resume(); res.on('end', () => done(res.statusCode)); });
    req.on('error', fail);
    req.end();
  });
}

// [method, path, status, key the JSON body must carry (or null)]
const ROWS = [
  ['GET', '/api/cadence-ui/available', 200, 'available'],
  ['GET', '/api/cadence-ui/belt', 200, 'units'],
  ['GET', '/api/cadence-ui/seats', 200, 'seats'],
  ['GET', '/api/cadence-ui/chains', 200, 'chains'],
  ['GET', '/api/cadence-ui/attention', 200, 'asks'],
  ['GET', '/api/cadence-ui/review', 200, 'inReview'],
  ['GET', '/api/cadence-ui/diary', 200, 'events'],
  ['GET', '/api/cadence-ui/diary?family=job&limit=5', 200, 'events'],
  ['GET', '/api/cadence-ui/diary?family=nope', 400, 'error'],
  ['GET', '/api/cadence-ui/health', 200, 'ok'],
  ['GET', '/api/cadence-ui/nope', 404, 'error'],
  ['GET', '/api/cadence-ui', 404, 'error'],
  ['GET', '/api/cadence-ui/belt/extra', 404, 'error'],
  ['GET', '/api/cadence-ui/index.html', 404, 'error'],
  ['RAW', '/api/cadence-ui/../../etc/passwd', 404, null],
  ['RAW', '/api/cadence-ui/%2e%2e/%2e%2e/etc/passwd', 404, null],
  ['RAW', '/api/cadence-ui/..%2fbelt', 404, null],
  ['POST', '/api/cadence-ui/belt', 405, 'error'],
  ['PUT', '/api/cadence-ui/seats', 405, 'error'],
  ['DELETE', '/api/cadence-ui/diary', 405, 'error'],
];

describe('attachCadenceUiRoutes', () => {
  it('answers "not configured" when the sibling is absent or in remote mode', async () => {
    await withApp({ uiDir: null }, async (base, mounted) => {
      assert.equal(mounted, false);
      const [available, belt] = await Promise.all(['available', 'belt'].map((p) => fetch(`${base}/api/cadence-ui/${p}`)));
      assert.deepEqual([available.status, (await available.json()).available], [200, false]);
      assert.deepEqual([belt.status, await belt.json()], [200, { configured: false, reason: 'Cadence was not found on the computer where Compose runs.', absent: true }]);
    });
    if (uiDir) await withApp({ uiDir, remote: true }, async (base, mounted) => {
      assert.equal(mounted, false);
      const belt = await fetch(`${base}/api/cadence-ui/belt`);
      assert.deepEqual([belt.status, await belt.json()], [200, { configured: false, reason: 'Cadence is only shown on the computer where Compose runs.' }]);
    });
  });

  it('serves every route read-only and runs only the fixed read-only commands', { skip: !uiDir }, async () => {
    const ran = [];
    const run = async ({ argv }) => {
      ran.push(argv);
      if (argv[2] === 'cadence' && argv[3] === 'history') return JSON.stringify({ first: null, last: null, damaged: [], plans: [] });
      const key = argv[2] === 'cadence' ? 'page' : BY_SCRIPT[argv[1].split('/').pop()];
      return readFileSync(join(FIX, 'cmd', `${key}.json`), 'utf8');
    };
    await withApp({ uiDir, opsRoot: join(FIX, 'ops'), stateDir: join(FIX, 'state'), scriptsDir: '/scripts', run }, async (base, mounted, port) => {
      assert.equal(mounted, true);
      for (const [method, path, status, key] of ROWS) {
        if (method === 'RAW') {
          assert.equal(await rawGet(port, path), status, path);
          continue;
        }
        const res = await fetch(`${base}${path}`, { method });
        assert.equal(res.status, status, `${method} ${path}`);
        if (key) assert.ok(key in (await res.json()), `${method} ${path} carries ${key}`);
      }
    });
    // The four fixed ops commands, the stored history of the plans (cadence 217edbe8), plus the two read-only reads the Cadence plan view makes since COMP-PLAN-STEP-STATE-1
    // (process liveness `ps`, and the plan store's list; `--root` is the fixture path, normalised away).
    const shapes = new Set(ran.map((a) => (a[2] === 'cadence' ? a.slice(1).join(' ') : `${a[1].split('/').pop()} ${a.slice(2).join(' ')}`.replace(/--root \S+/, '--root <fixtures>'))));
    assert.deepEqual([...shapes].sort(), ['-axo pid=,lstart=', '-m cadence history --json --plans', '-m cadence page --json', 'jobs.py list --json --diagnostics', 'owner_queue.py list --json', 'usage_watch.py status --json', 'work-plan-cli.js list --full --json --root <fixtures>']);
  });
});

/** COMP-ROOM-DAY, rows 072-074: the reading half travels with the build, and Cadence is found (or missed) without a setting. */
describe('an installed Compose, no Cadence checkout beside it', { skip: !uiDir }, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'cadence-installed-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const packed = join(tmp, 'dist', 'cadence-server');
  const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
  const installed = (home) => ({ home, env: {}, source: resolveCadenceServer({ env: {}, home, packed, uiDir: null }) });
  const get = async (base, path) => { const r = await fetch(`${base}/api/cadence-ui/${path}`); return { status: r.status, body: await r.json() }; };
  const OPS = ['work', 'SmartMemory', 'ops'];

  it('the build carries the read-only server, its own files only and no path of this computer', async () => {
    const link = join(tmp, 'cadence-ui-link'); // a checkout that is a link packs the same
    symlinkSync(uiDir, link);
    const files = await packCadenceServer({ uiDir: link, outDir: packed });
    assert.ok(files.includes('server/handler.mjs') && files.every((f) => f.startsWith('server/')), files.join());
    assert.doesNotMatch(readFileSync(join(packed, 'handler.mjs'), 'utf8'), /\/Users\//);
    assert.equal(readFileSync(join(packed, 'config.example.json'), 'utf8').trim(), '{}');
    assert.equal(resolveCadenceServer({ env: { COMPOSE_CADENCE_UI_DIR: 'none' }, home: tmp, packed }), null);
  });

  it('without any Cadence it says so; Cadence\'s first record opens the screens without a restart', async () => {
    const home = join(tmp, 'home-a');
    const app = express();
    assert.equal(await attachCadenceUiRoutes(app, installed(home)), true);
    const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      assert.deepEqual(await get(base, 'available'), { status: 200, body: { available: false, reason: 'Cadence was not found on the computer where Compose runs.' } });
      assert.deepEqual(await get(base, 'belt'), { status: 200, body: { configured: false, reason: 'Cadence was not found on the computer where Compose runs.', absent: true } });
      assert.equal(app.locals.cadenceUiHandler, undefined, 'Day and Fleet see no Cadence either');
      put(join(home, ...OPS, 'queues', 'print-units.json'), JSON.stringify({ units: [{ id: 'PR-1', state: 'ready', filed_at: new Date().toISOString() }] }));
      put(join(home, ...OPS, 'events', 'live', `${new Date().toISOString().slice(0, 10)}.jsonl`), '');
      assert.deepEqual((await get(base, 'available')).body, { available: true });
      assert.equal(typeof app.locals.cadenceUiHandler, 'function');
      const belt = await get(base, 'belt');
      assert.deepEqual([belt.status, belt.body.units.map((u) => u.id)], [200, ['PR-1']]);
      assert.deepEqual((await get(base, 'diary')).body.errors, []);
      const attention = JSON.stringify((await get(base, 'attention')).body.errors);
      assert.match(attention, /the Cadence program was not found/);
      assert.doesNotMatch(attention, /No module named/);
    } finally { server.close(); }
  });

  it('with Cadence in its usual place its own settings say where its records are', async () => {
    const home = join(tmp, 'home-b');
    const root = join(home, 'work', 'forge', 'cadence');
    put(join(root, 'cadence', '__main__.py'), '');
    put(join(root, 'config.example.json'), JSON.stringify({ ops_root: '~/nowhere', state_dir: '~/.cadence' }));
    put(join(root, 'config.local.json'), JSON.stringify({ ops_root: '~/shop', state_dir: '~/shop-state' }));
    put(join(home, 'shop', 'queues', 'desk-units.json'), JSON.stringify({ units: [{ id: 'DK-1', state: 'ready', filed_at: new Date().toISOString() }] }));
    put(join(home, 'shop-state', 'snapshot.json'), readFileSync(join(FIX, 'state', 'snapshot.json'), 'utf8'));
    const opts = installed(home);
    assert.equal(opts.source.engine, root);
    await withApp(opts, async (base) => {
      assert.deepEqual((await get(base, 'available')).body, { available: true });
      assert.deepEqual((await get(base, 'belt')).body.units.map((u) => u.id), ['DK-1']);
      assert.deepEqual((await get(base, 'belt')).body.errors, [], 'the saved state is read from the folder the settings name');
    });
  });
});
