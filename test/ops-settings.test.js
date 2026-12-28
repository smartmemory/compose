/**
 * ops-settings.test.js: `ops_root` and `decisionWriters` of .compose/compose.json. Every reader of the operations records
 * finds made-up records in the named folder, says so when that folder is not there, and keeps its usual folder without the
 * setting. The startup root of this process is a scratch workspace whose settings name both.
 */
import './helpers/git-env-scrub.js';
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'ops-settings-')));
after(() => rmSync(TMP, { recursive: true, force: true }));
const put = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
};
const HOME = join(TMP, 'home');
const PLAIN = join(TMP, 'plain'); // a workspace without the settings
const SHOP = join(TMP, 'shop'); // the workspace the server starts in
const RECORDS = join(TMP, 'shop-records');
const GONE = join(TMP, 'gone'); // its ops_root is a folder that does not exist
const configOf = (root, value) => put(join(root, '.compose', 'compose.json'), value);
configOf(PLAIN, { version: 2 });
configOf(SHOP, { version: 2, ops_root: '../shop-records', decisionWriters: ['night-desk', 'a.b'], paths: { roadmap: 'docs/ROADMAP.md' } });
configOf(GONE, { version: 2, ops_root: '../not-there', paths: { roadmap: 'docs/ROADMAP.md' } });

for (const key of Object.keys(process.env)) if (/^(COMPOSE_|SM_OWNER_QUEUE|CADENCE_)/.test(key)) delete process.env[key];
process.env.HOME = HOME;
process.env.COMPOSE_TARGET = SHOP;

const settings = await import('../lib/ops-settings.js');
const setup = await import('../lib/ops-setup.js');
const gates = await import('../lib/owner-gates.js');
const { fileForRoot } = await import('../lib/owner-gates-cli.js');
const { liveRecordsConfig, buildLiveRecords } = await import('../lib/roadmap-live-records.js');
const { readActivity } = await import('../lib/roadmap-activity.js');
const { recordLaunchEvent } = await import('../lib/launch-events.js');
const missingBefore = [setup.neverHad(join(TMP, 'not-there', 'queues'), [], {}), setup.hasOpsSetup({}, HOME)];
const { MACHINE_WRITERS } = await import('../lib/decisions-ledger.js');
const { DEFAULT_QUEUES_DIR, resolveProcessSources } = await import('../server/process-routes.js');
const USUAL = dirname(DEFAULT_QUEUES_DIR); // the usual operations folder
const { attachOpsStatusRoutes, opsStatusDirOf, resolveOpsStatusDir } = await import('../server/ops-status-routes.js');
const { effortsPaths, attachEffortsRoutes } = await import('../server/efforts-routes.js');
const { attachDecisionsRoutes } = await import('../server/decisions-routes.js');
const { attachCadenceUiRoutes } = await import('../server/cadence-ui-routes.js');

const ENV = { HOME };
const collect = () => { const said = []; return { said, warn: (m) => said.push(String(m)) }; };

describe('reading the two settings', () => {
  it('ops_root: relative to the project, ~ is home, absolute stays; not set is null and silent', () => {
    const { said, warn } = collect();
    const at = (ops_root) => settings.opsRootIn({ ops_root }, '/p/shop', { env: ENV, warn });
    assert.deepEqual([at('../r'), at('~/r'), at('~'), at('/r'), at(undefined)], ['/p/r', join(HOME, 'r'), HOME, '/r', null]);
    assert.equal(settings.opsRootOf(join(TMP, 'no-project'), { warn }), null);
    assert.deepEqual(said, []);
  });

  it('a malformed ops_root is one warning and the usual folder', () => {
    const { said, warn } = collect();
    for (let i = 0; i < 3; i += 1) assert.equal(settings.opsRootIn({ ops_root: 7 }, '/p/shop', { warn }), null);
    assert.equal(said.length, 1);
    assert.match(said[0], /WARNING ops_root .*not a folder path/);
  });

  it('decisionWriters: default when not set; malformed is one warning and the default; a non-name is dropped with one', () => {
    const { said, warn } = collect();
    const DEFAULT = ['owner-chat', 'desk-chat'];
    assert.deepEqual(settings.decisionWriters({}, warn), DEFAULT);
    assert.deepEqual(settings.decisionWriters({ decisionWriters: [] }, warn), []);
    assert.deepEqual(said, []);
    for (let i = 0; i < 2; i += 1) assert.deepEqual(settings.decisionWriters({ decisionWriters: 'night-desk' }, warn), DEFAULT);
    assert.deepEqual(settings.decisionWriters({ decisionWriters: ['night-desk', 4, 'two words', 'a:b'] }, warn), ['night-desk']);
    assert.equal(said.length, 2);
    assert.match(said[0], /WARNING decisionWriters .*not an array/);
    assert.match(said[1], /WARNING decisionWriters had 3 /);
  });

  it('decisionWriters: a name of a script is refused with one warning that names it, the others stay', () => {
    const { said, warn } = collect();
    for (let i = 0; i < 2; i += 1) assert.deepEqual(settings.decisionWriters({ decisionWriters: ['watchdog', 'night-desk', 'UTC'] }, warn), ['night-desk']);
    assert.equal(said.length, 1);
    assert.match(said[0], /WARNING decisionWriters .*"watchdog", "UTC"/);
    for (const name of MACHINE_WRITERS) assert.deepEqual(settings.decisionWriters({ decisionWriters: [name] }, () => {}), [], name);
  });

  it('an unreadable settings file is one warning, not silence', () => {
    const root = join(TMP, 'broken');
    configOf(root, '{ nope');
    const { said, warn } = collect();
    assert.equal(settings.opsRootOf(root, { warn }), null);
    assert.deepEqual(settings.decisionWritersOf(root, warn), ['owner-chat', 'desk-chat']);
    assert.equal(said.length, 1);
    assert.match(said[0], /WARNING .*unreadable/);
  });
});

describe('where each reader looks', () => {
  it('queues, status pages, ledger folder and owner queue: variable, then ops_root, then the usual folder', () => {
        const at = (env, root) => {
      const s = resolveProcessSources({ ...env, COMPOSE_PROCESS_EXTRA: '' }, root);
      return [s.queuesDir, s.statusDir, gates.resolveOwnerQueueFile(env, root)];
    };
    assert.deepEqual(at(ENV, SHOP), [join(RECORDS, 'queues'), join(RECORDS, 'status', 'out'), join(RECORDS, 'coordination', 'owner-queue.jsonl')]);
    for (const path of at(ENV, PLAIN)) assert.ok(path.startsWith(USUAL), path);
    assert.deepEqual(at({ ...ENV, COMPOSE_PROCESS_QUEUES_DIR: '/v/queues', COMPOSE_OPS_STATUS_DIR: '/v/out', COMPOSE_OWNER_QUEUE_FILE: '/v/q.jsonl' }, SHOP), ['/v/queues', '/v/out', '/v/q.jsonl']);
    assert.equal(effortsPaths(ENV, SHOP).opsRoot, RECORDS);
    assert.equal(effortsPaths(ENV, PLAIN).opsRoot, RECORDS, 'the folder comes from the startup root, not from a selected workspace');
  });

  it('the owner queue in the folder is read, and a missing one is unreadable with a warning', () => {
    const ask = { id: 'PAINT-1', by: 'night-desk', text: 'Blue or green?', ts: 1793740674, status: 'open', answer: null, options: [{ value: 'blue', label: 'Blue' }, { value: 'green', label: 'Green' }] };
    put(join(RECORDS, 'coordination', 'owner-queue.jsonl'), JSON.stringify(ask) + '\n');
    assert.equal(fileForRoot(SHOP), join(RECORDS, 'coordination', 'owner-queue.jsonl'));
    assert.deepEqual(gates.readOwnerGates({ root: SHOP, env: ENV }).gates.map((g) => g.id), ['owner:PAINT-1']);
    const { said, warn } = collect();
    assert.equal(gates.readOwnerGates({ root: GONE, env: ENV, warn }).unreadable, true);
    assert.equal(said.length, 1);
    assert.match(said[0], /not-there/);
  });

  it('closing: the queue in the folder is the live one, and then no other file is', () => {
    const stub = join(TMP, 'close.py');
    const ran = join(TMP, 'closed.txt');
    put(stub, `open(${JSON.stringify(ran)}, 'a').write('ran\\n')\n`);
    const env = { ...ENV, PATH: process.env.PATH, COMPOSE_FLEET_OWNER_QUEUE: stub };
    const file = join(RECORDS, 'coordination', 'owner-queue.jsonl');
    const { version } = gates.readOwnerGates({ file, env }).gates[0];
    const codeOf = (root) => { try { gates.closeOwnerGate({ gateId: 'owner:PAINT-1', option: 'blue', version, file, root, env }); return null; } catch (e) { return e.code; } };
    assert.equal(codeOf(PLAIN), 'OWNER_GATE_SCRATCH_UNGUARDED');
    assert.equal(existsSync(ran), false, 'refused before the script ran');
    assert.notEqual(codeOf(SHOP), 'OWNER_GATE_SCRATCH_UNGUARDED');
    assert.equal(existsSync(ran), true);
  });

  it('a named folder that is not there is reported, where an unnamed one is no fault', () => {
    assert.deepEqual(missingBefore, [true, false]);
    const sources = resolveProcessSources({ ...ENV, COMPOSE_PROCESS_EXTRA: '' }, GONE);
    assert.equal(sources.queuesExpected(), true);
    assert.equal(setup.hasOpsSetup({}, HOME), true);
    assert.equal(setup.neverHad(join(TMP, 'not-there', 'coordination', 'ledger.md'), [], ENV), false);
    assert.equal(opsStatusDirOf(ENV, GONE), join(TMP, 'not-there', 'status', 'out'));
    assert.equal(resolveOpsStatusDir(ENV, GONE), null);
  });

  it('the name counts for the folder and the home it was given for, not for another project or home', () => {
    const expected = (home, root) => resolveProcessSources({ HOME: home, COMPOSE_PROCESS_EXTRA: '' }, root).queuesExpected;
    const [one, other] = [join(TMP, 'home-one'), join(TMP, 'home-other')];
    const plain = expected(one, PLAIN);
    assert.equal(plain(), false);
    assert.equal(expected(one, GONE)(), true);
    assert.equal(plain(), false, 'the project without the setting is told nothing new');
    assert.equal(setup.neverHad(join(TMP, 'not-there-either', 'queues'), [], { HOME: one }), true, 'a folder that only begins alike');
    assert.deepEqual([setup.hasOpsSetup({}, one), setup.hasOpsSetup({}, other)], [true, false]);
    assert.equal(setup.neverHad(join(TMP, 'not-there', 'queues'), [], { HOME: other }), true);
  });

  it('status pages: a named folder that is missing or is a file is a warning in the log and in the answer', async () => {
    const root = join(TMP, 'pages');
    const out = join(TMP, 'pages-records', 'status', 'out');
    const index = async (env = ENV, options = {}) => {
      const { said, warn } = collect();
      const app = express();
      attachOpsStatusRoutes(app, { env, root, warn, ...options });
      return { said, body: await getJson(app, '/api/ops-status/index'), app };
    };
    configOf(root, { ops_root: '../pages-records' });
    for (const make of [() => {}, () => put(out, 'a file')]) {
      make();
      const { said, body } = await index();
      assert.deepEqual([body.pages, said.length], [[], 1]);
      assert.match(said[0], /WARNING .*pages-records\/status\/out/);
      assert.match(body.warning, /ops_root/);
      assert.equal(body.warning.includes(HOME), false);
    }
    assert.deepEqual((await index(ENV, { root: PLAIN })).said, []);
    assert.deepEqual((await index({ ...ENV, COMPOSE_OPS_STATUS_DIR: join(TMP, 'nope') })).body, { pages: [] }, 'the variable is as before');
    const remote = collect();
    attachOpsStatusRoutes(express(), { env: ENV, root, warn: remote.warn, remote: true });
    assert.deepEqual(remote.said, []);
    rmSync(out);
    put(join(out, 'paint', 'status.html'), 'x');
    const there = await index();
    assert.deepEqual([there.body, there.said], [{ pages: ['paint'] }, []]);
    rmSync(out, { recursive: true });
    const gone = await getJson(there.app, '/api/ops-status/index');
    assert.deepEqual([gone.pages, /ops_root/.test(gone.warning), there.said.length], [[], true, 1], 'a folder that goes away later');
  });

  it('Cadence: its own ops_root wins, then this one, then the usual folder', async () => {
    const handler = join(TMP, 'cadence', 'handler.mjs');
    put(handler, `export const createHandler = ({ opsRoot }) => (req, res) => res.json({ opsRoot });
      export const cadenceConfig = async (root) => ({ cfg: root.endsWith('own') ? { ops_root: '/own/records' } : {} });
      export const runCommand = async () => '';`);
    const seen = [];
    for (const [root, projectRoot] of [['x', SHOP], ['own', SHOP], ['x', PLAIN]]) {
      const app = express();
      await attachCadenceUiRoutes(app, { env: ENV, home: HOME, projectRoot, source: { root: join(TMP, 'cadence', root), handler, engine: '/engine' } });
      seen.push((await getJson(app, '/api/cadence-ui/belt')).opsRoot);
    }
    assert.deepEqual(seen, [RECORDS, '/own/records', USUAL]);
  });
});

async function getJson(app, path) {
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try { return await (await fetch(`http://127.0.0.1:${server.address().port}${path}`)).json(); } finally { server.close(); }
}

describe('the readers find made-up records in the folder', () => {
  const ROADMAP = '# Roadmap\n\n## Active\n\n### PAINT-WALL-1 — Paint the wall\n**Status:** PLANNED\n';
  put(join(SHOP, 'docs', 'ROADMAP.md'), ROADMAP);
  put(join(GONE, 'docs', 'ROADMAP.md'), ROADMAP);
  put(join(RECORDS, 'status', 'work-map.md'), '# Work map\n\n| # | Block | State | Next | Waits on | Source |\n|---|---|---|---|---|---|\n| 7 | Painting | ACTIVE | x | y | z |\n');
  put(join(RECORDS, 'status', 'work-map.blocks.json'), { _not_sure: { ids: [] }, 7: { roadmap: ['PAINT-'] } });
  put(join(RECORDS, 'units', 'PAINT-WALL-1', 'brief.md'), '# PAINT-WALL-1: paint it\n');
  put(join(RECORDS, 'queues', 'paint-units.json'), { units: { 'PAINT-WALL-1': { filed_at: '2026-12-01T00:00:00Z' } } });

  it('roadmap map: blocks, block rules, units and queue stamps', () => {
    const { said, warn } = collect();
    const doc = buildLiveRecords(liveRecordsConfig(SHOP, { warn }), { warn });
    const of = (level) => doc.records.filter((r) => r.level === level);
    assert.deepEqual(of('block').map((b) => b.id), ['7']);
    assert.deepEqual(of('feature').map((f) => [f.id, f.parent]), [['PAINT-WALL-1', '7']]);
    assert.deepEqual(of('task').map((t) => [t.id, t.stamps.filed]), [['PAINT-WALL-1', '2026-12-01']]);
    assert.deepEqual(said.filter((m) => !/git blame/.test(m)), [], 'the scratch folder is no git checkout; nothing else is missing');
  });

  it('roadmap map: a folder that is not there warns, and roadmap.paths still wins', () => {
    const { said, warn } = collect();
    const doc = buildLiveRecords(liveRecordsConfig(GONE, { warn }), { warn });
    assert.ok(doc.records.some((r) => r.id === 'PAINT-WALL-1'), 'the roadmap itself is still shown');
    assert.match(said.join('\n'), /WARNING.*not-there/);
    const root = join(TMP, 'own-paths');
    configOf(root, { ops_root: '../shop-records', paths: { roadmap: 'R.md' }, roadmap: { paths: { units: 'my-units' } } });
    assert.deepEqual([liveRecordsConfig(root).paths.units, liveRecordsConfig(root).paths.queues], ['my-units', '../shop-records/queues']);
  });

  it('roadmap activity: the job record of a launch is found in the folder, and never without it', () => {
    const at = new Date(Date.now() - 6000).toISOString();
    const data = { cut: 'c', revision: 'r', workspace: 'shop', portfolio: true, features: [{ id: 'api:PAINT-WALL-1', project: 'api' }] };
    const scope = { version: 1, project: 'api', workspace: 'shop', code: 'PAINT-WALL-1', run: 'run1', step: 'review', wave: 'A', attempt: 1, responsible: 'reviewer', checkAt: at };
    const e = { scope, unit: 'PAINT-WALL-1', label: 'job-1', session: 'night-desk', mark: 'm:1', attempt: 0, at, ts: at, source: 'detach_job', tool: 'launch.failed', idempotency_key: 'k1', exit_code: 1 };
    put(join(RECORDS, 'units', e.unit, 'job-1.job.json'), { mark: e.mark, unit: e.unit, label: e.label, scope, session: e.session });
    put(join(SHOP, '.stratum', 'ts', 'flows', 'run1.json'), { id: 'run1', steps: { review: { attempts: [{ attempt: 1, at, result: { roadmap: { ...scope, jobMark: e.mark, unit: e.unit } } }] } } });
    mkdirSync(join(SHOP, '.compose', 'data'), { recursive: true });
    assert.equal(recordLaunchEvent(SHOP, e).status, 'written');
    const found = readActivity(SHOP, data, Date.now());
    assert.deepEqual([found.status, found.rows.length], ['ok', 1]);
    const config = readFileSync(join(SHOP, '.compose', 'compose.json'), 'utf8');
    try {
      configOf(SHOP, { ...JSON.parse(config), ops_root: '../not-there' });
      const lost = readActivity(SHOP, data, Date.now());
      assert.deepEqual([lost.status, lost.rows.length], ['unverified', 0]);
    } finally { configOf(SHOP, config); }
  });

  it('efforts: a named folder that is not there is a source error, not an absence', async () => {
    const config = readFileSync(join(SHOP, '.compose', 'compose.json'), 'utf8');
    const read = async () => {
      const app = express();
      attachEffortsRoutes(app, { env: { ...ENV, COMPOSE_PROCESS_EXTRA: '' }, warn: () => {} });
      return (await getJson(app, '/api/efforts')).sources;
    };
    try {
      configOf(SHOP, { ...JSON.parse(config), ops_root: '../not-there' });
      const lost = await read();
      assert.deepEqual([lost.ledger.ok, lost.blocks.ok], [false, false]);
    } finally { configOf(SHOP, config); }
  });

  it('decisions page: the names and the folder of the startup root', async () => {
    put(join(RECORDS, 'coordination', 'ledger.md'), [
      '- 2026-11-01 09:00 night-desk: OWNER: paint the wall blue.',
      '- 09:10 a.b: OWNER: buy two brushes.',
      '- 09:20 paint-crew: OWNER (via night-desk): the wall gets two coats.',
      '- 09:30 paint-crew: OWNER (via owner-chat): paint the door green.',
    ].join('\n') + '\n');
    const app = express();
    attachDecisionsRoutes(app, { env: { ...ENV, COMPOSE_PROCESS_EXTRA: '' }, deps: { warn: () => {}, info: () => {}, dataDir: () => join(TMP, 'data') } });
    const { rows } = await getJson(app, '/api/decisions?size=50');
    assert.deepEqual(rows.filter((r) => r.line).map((r) => [r.line, r.by, r.relay]).sort((a, b) => a[0] - b[0]),
      [[1, 'night-desk', false], [2, 'a.b', false], [3, 'paint-crew', true], [4, 'paint-crew', false]]);
  });

  it('the test slice script reads the folder', () => {
    const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' });
    const root = join(TMP, 'slice');
    const docs = join(root, 'smart-memory-docs');
    const ops = join(TMP, 'slice-records');
    configOf(root, { ops_root: '../slice-records' });
    const commit = (dir, date) => {
      git(dir, 'add', '.');
      execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x'], { env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
    };
    const roadmap = join(docs, 'docs', 'ROADMAP.md');
    put(roadmap, '# Roadmap\n');
    git(docs, 'init', '-q');
    commit(docs, '2026-11-01T00:00:00Z');
    put(roadmap, ROADMAP);
    commit(docs, '2026-12-01T00:00:00Z');
    put(join(ops, 'status', 'work-map.md'), readFileSync(join(RECORDS, 'status', 'work-map.md'), 'utf8').replace('| 7 |', '| 1 |'));
    const rows = Object.fromEntries(['1', '2', '3'].map((n) => [n, { roadmap: n === '1' ? ['PAINT-'] : [] }]));
    put(join(ops, 'status', 'work-map.blocks.json'), { _not_sure: { ids: [] }, ...rows });
    put(join(ops, 'units', 'PAINT-WALL-1', 'brief.md'), '# PAINT-WALL-1: paint it\n');
    git(ops, 'init', '-q');
    commit(ops, '2026-12-01T00:00:00Z');
    const out = join(TMP, 'slice.json');
    const script = fileURLToPath(new URL('../scripts/roadmap-test-slice-build.mjs', import.meta.url));
    const run = (to) => spawnSync(process.execPath, [script, '--root', root, '--out', to, '--block-assignment', join(TMP, 'none.json')], { encoding: 'utf8' });
    const built = run(out);
    assert.equal(built.status, 0, built.stderr);
    const { records } = JSON.parse(readFileSync(out, 'utf8'));
    assert.deepEqual(records.filter((r) => r.level !== 'block').map((r) => [r.level, r.id, r.parent]), [['feature', 'PAINT-WALL-1', '1'], ['task', 'PAINT-WALL-1', 'PAINT-WALL-1']]);
    const refused = run(join(ops, 'status', 'work-map.md'));
    assert.equal(refused.status, 2, 'the records in the folder are inputs, never the output');
  });
});
