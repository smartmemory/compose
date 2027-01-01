import { test } from 'node:test';
import { appendFileSync, rmSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { model } from '../src/overview/model.js';
import { FLEET_RECORD_PATHS, checkPathsAreRequired, fleetRecordEnv, isolateProcess, requireSandboxPaths } from './helpers/record-sandbox.js';

const box = isolateProcess('readiness-box-');
const { resolveCadenceUiDir } = await import('../lib/cadence-ui-link.js');
const { attachCadenceUiRoutes } = await import('../server/cadence-ui-routes.js');
const { projectReadiness } = await import('../server/cadence-readiness.js');
const { loadLaunchables } = await import('../server/launch-scope-routes.js');
const { attachFleetRoutes } = await import('../server/fleet-routes.js');
const { launchWorld } = await import('./helpers/launch-world.js');

const DESK_PATHS = [...FLEET_RECORD_PATHS, 'CADENCE_CONFIG'];
const uiDir = resolveCadenceUiDir();
const byId = list => Object.fromEntries(list.map(unit => [unit.id, unit]));

test('stops with the name of a record path that is missing or outside the made folder', () => {
  checkPathsAreRequired({ ...fleetRecordEnv(box.root), CADENCE_CONFIG: join(box.root, 'cadence.json') }, box.root, DESK_PATHS);
});

test('an absent project binding never reuses another project’s verdict or leaves a false zero', async t => {
  const w = await launchWorld(t);
  const req = { app: w.app, workspace: { id: 'different', root: w.units }, get: () => 'different' };
  const raw = Object.freeze({
    readiness: Object.freeze({ launchable: 1, ready: 2 }),
    ready: [
      Object.freeze({ id: 'RD1-A', lane: 'print', column: 'ready', decision: 'launchable' }),
      Object.freeze({ id: 'RD2-A', lane: 'print', column: 'ready', decision: 'blocked', blockers: ['On hold'] }),
    ],
  });
  const answer = await projectReadiness(req, raw, 'ready');
  assert.equal(answer.readiness.launchable, null);
  assert.equal(answer.ready[0].decision, 'unknown');
  assert.equal(answer.ready[1], raw.ready[1]);
  assert.equal(raw.ready[0].decision, 'launchable');
  assert.equal(raw.readiness.launchable, 1);
  const changed = await projectReadiness(req, { ...raw, ready: [] }, 'ready');
  assert.equal(changed.readiness.launchable, null);
  assert.match(changed.readiness.unavailableReason, /queue changed/);
  assert.deepEqual(w.calls, []);
});

// The same Cadence reading stays cached while the release decision in this project changes.
async function desk(t) {
  const w = await launchWorld(t);
  for (const n of [2, 3, 4, 5]) {
    w.feature('RD-' + n, n === 2 ? { planningFactors: { version: 1, release: 'hold' } } : {});
    w.unit('RD' + n + '-A', 'RD-' + n);
  }
  w.write('ops/units/RD3-A/brief.md', '# Missing model\nwork-kind: fix-round\n');
  w.write('ops/units/RD4-A/brief.md', '# Invalid model\nwork-kind: fix-round\nmodel: bad value\n');
  w.write('ops/units/RD5-A/brief.md', '# Missing work kind\nmodel: sonnet\n');
  const units = Object.fromEntries(Object.keys(w.rows).map(id => ['print/' + id, { decision: 'launchable' }]));
  w.write('state/snapshot.json', { ts: Date.now() / 1000, readiness: { summary: { launchable: 5, ready: 5 }, units } });
  const env = requireSandboxPaths({
    ...fleetRecordEnv(w.root), HOME: w.root, PATH: process.env.PATH,
    CADENCE_CONFIG: w.write('test-cadence.json', { ui: { extra_lanes: { forge: null } } }),
    COMPOSE_FLEET_STRATUM_BIN: join(w.root, 'stratum.sh'),
    COMPOSE_FLEET_PYTHON: process.execPath,
    COMPOSE_FLEET_CADENCE_SNAPSHOT: join(w.root, 'state/snapshot.json'),
  }, w.root, DESK_PATHS);
  if (uiDir) await attachCadenceUiRoutes(w.app, {
    uiDir, env, home: w.root, opsRoot: join(w.root, 'ops'), stateDir: join(w.root, 'state'),
    scriptsDir: join(w.root, 'scripts'), run: async () => JSON.stringify(w.asks ?? []),
  });
  attachFleetRoutes(w.app, { env, ownerQueueFile: null });
  return w;
}

function earlierPass(w, reasons = [], overrides = {}) {
  const units = reasons.length ? { 'print/RD1-A': {
    decision: 'blocked', blocker: reasons[0], blockers: reasons,
  } } : {};
  w.write('state/snapshot.json', { ts: Date.now() / 1000 - 60, next_tick_at: Date.now() / 1000 + 600,
    readiness: { summary: { launchable: 0, ready: Object.keys(units).length }, units }, ...overrides });
}

if (uiDir) test('Start, Queue, Fleet and Overview recognize a newly filed unit before the next tick', async t => {
  const w = await desk(t);
  earlierPass(w);
  w.unit('RD1-A', 'RD-1', { priority: 'P1' });
  w.write('ops/units/RD1-A/brief.md', '# File now\nmodel: sonnet\nwork-kind: author\n');
  assert.ok((await w.preview()).status >= 400, 'a degraded pass is not a positive filing acknowledgment');
  w.authorCheck = { decision: 'pass', ack: true, row_lane: 'print', unit: 'OTHER' };
  assert.ok((await w.preview()).status >= 400);
  w.authorCheck.unit = 'RD1-A';
  const plan = await w.preview();
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  const list = byId((await w.get('/api/launch/list')).body.entries);
  assert.equal(list['RD1-A'].launchable, true);
  assert.ok(list['RD1-A'].cadence.evaluatedAt);
  assert.ok(list['RD1-A'].cadence.nextEvaluationAt);
  assert.equal(list['RD1-A'].cadence.rechecked, true);
  const queue = (await w.get('/api/cadence-ui/belt')).body;
  const fleet = (await w.get('/api/fleet')).body;
  const overview = model('desk', {}, fleet);
  for (const rows of [queue.units, fleet.sources.cadence.value.ready, overview.queue]) {
    assert.equal(byId(rows)['RD1-A'].decision, 'launchable');
  }
  assert.equal(queue.readiness.launchable, 1);
  assert.equal(overview.launchable, 1);
  w.asks = [{ id: 'q-now', unit: 'RD1-A', status: 'open', text: 'Pause?' }];
  assert.match((await w.launch(plan)).body.error, /q-now/);
  assert.deepEqual(w.calls, []);
  w.asks = [];
  assert.equal((await w.launch(await w.preview())).status, 200);
  assert.equal(w.calls.length, 1);
});

if (uiDir) test('only proven changes clear specific old blockers, never the other reasons or a live hold', async t => {
  const w = await desk(t);
  earlierPass(w, ['held: held', 'no brief']);
  w.unit('RD1-A', 'RD-1', { held: true });
  assert.ok((await w.preview()).status >= 400);
  w.unit('RD1-A', 'RD-1');
  assert.equal((await w.preview()).status, 200);
  earlierPass(w, ['held: held', 'cap reached']);
  assert.match((await w.preview()).body.error, /cap reached/);
  earlierPass(w, ['no brief']);
  w.write('ops/units/RD1-A/filed.md', '# Discovery\n# HELD items are listed below\n');
  assert.equal((await w.preview()).status, 200);
  w.write('ops/units/RD1-A/filed.md', '# Discovery\nLane: print. PARKED UNTIL XX-5 LANDED\n');
  assert.match((await w.preview()).body.error, /PARKED/);
  w.write('ops/units/RD1-A/filed.md', 'Lane: UNPARKED. PARKED UNTIL XX-5 LANDED\n');
  w.write('ops/queues/print.md', '| RD1-A | **held** | owner reviewing |\n');
  assert.match((await w.preview()).body.error, /print.md/);
  w.write('ops/queues/print.md', '');
  w.write('ops/units/RD1-A/filed.md', 'OUTSIDE: XX-5\n');
  assert.match((await w.preview()).body.error, /XX-5/);
  assert.deepEqual(w.calls, []);
});

if (uiDir) test('an outside wait in the brief blocks the plan, the list and an already previewed start', async t => {
  const w = await desk(t);
  const plan = await w.preview();
  assert.equal(plan.status, 200);
  appendFileSync(join(w.root, 'ops/units/RD1-A/brief.md'), '\nOUTSIDE: PRE-4\n');
  assert.match((await w.preview()).body.error, /PRE-4/);
  const entry = byId((await w.get('/api/launch/list')).body.entries)['RD1-A'];
  assert.equal(entry.launchable, false);
  assert.match(entry.why, /PRE-4/);
  assert.notEqual((await w.launch(plan)).status, 200);
  earlierPass(w);
  assert.match((await w.preview()).body.error, /PRE-4/);
  assert.deepEqual(w.calls, []);
});

if (uiDir) test('a current check clears only the parts of a compound hold it can verify', async t => {
  const w = await desk(t);
  w.write('ops/queues/print.md', '| RD1-A | ready | open |');
  w.write('ops/units/RD1-A/filed.md', '# Ready\n');
  for (const why of ['held: held; owner_held', 'held: stage=held by owner', 'held: queues/print.md',
    'held: held; queues/print.md; filed.md: HELD: owner looks first; see notes']) {
    earlierPass(w, [why]);
    const plan = await w.preview();
    assert.equal(plan.status, 200, why + ': ' + plan.body.error);
  }
  for (const why of ['held: held; cap reached', 'held: queues/missing.md', 'held: stage=held; unknown', 'held: parked_until']) {
    earlierPass(w, [why]);
    assert.equal((await w.preview()).status, 409, why);
  }
  earlierPass(w, ['held: queues/print.md']);
  w.write('ops/queues/print.md', '| RD1-A | held | owner reviewing |');
  assert.match((await w.preview()).body.error, /print.md/);
  assert.deepEqual(w.calls, []);
});

if (uiDir) test('an unreadable queue identifies the file and cannot be mistaken for clearance', async t => {
  const w = await desk(t);
  writeFileSync(join(w.root, 'ops/queues/other.md'), Buffer.from([0xff]));
  const blocked = await w.preview();
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error, /queues\/other\.md/);
  assert.deepEqual(w.calls, []);
});

if (uiDir) test('an ended job on a still-ready row can retry only its own stamp and never an unrelated job', async t => {
  const w = await desk(t);
  const receipt = await w.launch(await w.preview());
  const label = receipt.body.job.label;
  const dispatched_at = '2026-12-24T00:00:00Z';
  w.queue('RD1-A', { state: 'ready', dispatched_at, title: 'Unit', roadmap_id: 'RD-1' });
  w.job('RD1-A', label, { exit: '1' });
  w.write('.compose/data/feature-events.jsonl', '');
  for (const reasons of [[], ['claimed: dispatched ' + dispatched_at, 'claimed: job file ' + label + '.job.json exited, row still ready']]) {
    earlierPass(w, reasons);
    const plan = await w.preview();
    assert.equal(plan.status, 200, JSON.stringify(plan.body));
    assert.ok(plan.body.entry.retry);
  }
  for (const why of ['claimed: job file other.job.json exited, row still ready', 'claimed: by someone', 'claimed: job other alive', 'owner ask pending']) {
    earlierPass(w, [why]);
    assert.ok((await w.preview()).status >= 400, why);
  }
  assert.equal(w.calls.length, 1);
});

if (uiDir) test('a missing scheduler reading, mismatched lane or broken snapshot gives an actionable refusal', async t => {
  const w = await desk(t);
  rmSync(join(w.root, 'state/snapshot.json'));
  assert.match((await w.preview()).body.error, /Cadence.*snapshot/i);
  w.write('state/snapshot.json', 'broken');
  assert.match((await w.preview()).body.error, /Cadence.*snapshot/i);
  earlierPass(w, [], { readiness: { summary: {}, units: { 'other/RD1-A': { decision: 'launchable' } } } });
  assert.ok((await w.preview()).status >= 400);
  earlierPass(w, ['held: held'], { ts: Date.now() / 1000 + 1 });
  assert.ok((await w.preview()).status >= 400);
  assert.deepEqual(w.calls, []);
});

if (uiDir) test('the Cadence decision applies to a fix round, including a hold after preview and during the display cache', async t => {
  const w = await desk(t);
  const preview = await w.preview();
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const reasons = ['held', 'owner_held', 'parked until OTHER-1 (1 not landed)', 'HELD: owner to review',
    'owner ask q-7', 'status=held', 'cap reached'];
  for (const why of reasons) {
    const units = { 'print/RD1-A': { decision: 'blocked', blocker: why, blockers: [why] } };
    w.write('state/snapshot.json', { ts: Date.now() / 1000, readiness: { summary: { launchable: 0, ready: 1 }, units } });
    const entry = byId((await w.get('/api/launch/list')).body.entries)['RD1-A'];
    assert.equal(entry.launchable, false, why);
    assert.equal(entry.why, why);
    const plan = await w.preview();
    assert.ok(plan.status >= 400);
    assert.equal(plan.body.error, why);
  }
  const reply = await w.launch(preview);
  assert.ok(reply.status >= 400, JSON.stringify(reply.body));
  assert.deepEqual(w.calls, []);
  for (const judgment of [{ decision: 'new-word' }, null]) {
    const units = { 'print/RD1-A': judgment, 'other/RD1-A': { decision: 'launchable' } };
    w.write('state/snapshot.json', { ts: Date.now() / 1000, readiness: { summary: { launchable: 1, ready: 1 }, units } });
    assert.ok((await w.preview()).status >= 400);
  }
  assert.deepEqual(w.calls, []);
});

test('a fresh local hold blocks a fix round before the next Cadence refresh, with no paid work', async t => {
  const w = await launchWorld(t);
  const preview = await w.preview();
  assert.equal(preview.status, 200);
  for (const flag of [{ held: true }, { owner_held: true }, { parked_until: ['OTHER-1'] }, { status: 'held' },
    { parked: true }, { canceled: true }, { cancelled: true }]) {
    w.unit('RD1-A', 'RD-1', flag);
    assert.ok((await w.preview()).status >= 400, JSON.stringify(flag));
    assert.equal(byId((await w.get('/api/launch/list')).body.entries)['RD1-A'].launchable, false);
  }
  w.unit('RD1-A', 'RD-1');
  w.write('ops/units/RD1-A/filed.md', 'HELD: the owner wants to look first\n');
  assert.match((await w.preview()).body.error, /HELD.*owner/);
  assert.ok((await w.launch(preview)).status >= 400);
  assert.deepEqual(w.calls, []);
});

if (uiDir) test('an open question stops a previously approved request, but an ended job can be retried after it is answered', async t => {
  const w = await desk(t);
  const approved = await w.preview();
  assert.equal(approved.status, 200);
  w.asks = [{ id: 'q-22', unit: 'RD1-A', status: 'open', text: 'Run it?' }];
  assert.match((await w.preview()).body.error, /q-22/);
  assert.ok((await w.launch(approved)).status >= 400);
  assert.deepEqual(w.calls, []);
  w.asks = [];
  const receipt = await w.launch(await w.preview());
  assert.equal(receipt.status, 200, JSON.stringify(receipt.body));
  w.queue('RD1-A', { state: 'authoring', dispatched_at: '2026-12-24T00:00:00Z', title: 'Unit', roadmap_id: 'RD-1' });
  w.job('RD1-A', receipt.body.job.label, { exit: '1' });
  w.write('.compose/data/feature-events.jsonl', '');
  const retry = await w.preview();
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  w.asks = [{ id: 'q-again', unit: 'RD1-A', status: 'open', text: 'What failed?' }];
  assert.ok((await w.launch(retry)).status >= 400);
  assert.equal(w.calls.length, 1);
});

test('a long Start list bounds simultaneous author checks and keeps every answer', async t => {
  const w = await launchWorld(t);
  for (let i = 1; i <= 12; i++) {
    const id = 'RD' + i + '-A';
    w.unit(id, 'RD-' + i);
    w.write('ops/units/' + id + '/brief.md', '# Work\nmodel: sonnet\nwork-kind: author\n');
  }
  let active = 0, peak = 0;
  const run = async () => {
    peak = Math.max(++active, peak);
    await new Promise(resolve => setTimeout(resolve, 15));
    active--;
    return { code: 0, stdout: '{"decision":"pass"}' };
  };
  const { entries } = await loadLaunchables(w.cfg, { run });
  assert.equal(entries.filter(e => e.hold?.decision === 'pass').length, 12);
  assert.ok(peak > 0 && peak <= 3, String(peak));
});

test('a broken Cadence board responds with an error instead of leaving the browser waiting', async t => {
  for (const body of ['throw Error("unavailable")', 'res.end("not JSON")']) {
    const w = await launchWorld(t);
    const handler = w.write('test-handler.mjs', 'export function createHandler() { return async (req,res) => { ' + body + ' } }');
    await attachCadenceUiRoutes(w.app, { home: w.root, source: { root: w.root, handler, engine: true }, opsRoot: join(w.root, 'ops') });
    assert.equal((await w.get('/api/cadence-ui/belt')).status, 503);
    assert.ok((await w.preview()).status >= 400);
    assert.deepEqual(w.calls, []);
  }
});

if (uiDir) test('Cadence, Fleet and Overview use project start decisions even when the Cadence snapshot is cached', async t => {
  const w = await desk(t);
  async function read(expected) {
    const list = byId((await w.get('/api/launch/list')).body.entries);
    const belt = (await w.get('/api/cadence-ui/belt')).body;
    const fleet = (await w.get('/api/fleet')).body;
    const cadence = fleet.sources.cadence.value;
    const overview = model('desk', {}, fleet);
    assert.equal(Object.keys(list).length, 5);
    assert.equal(list['RD1-A'].launchable, true);
    if (expected === 1) assert.equal(list['RD2-A'].why, 'On release hold');
    if (expected < 3) assert.match(list['RD3-A'].why, /model/);
    else assert.equal(list['RD3-A'].launchable, true);
    assert.match(list['RD4-A'].why, /model/);
    assert.match(list['RD5-A'].why, /work kind/);
    for (const [name, rows, count] of [
      ['Cadence', belt.units, belt.readiness.launchable],
      ['Fleet', cadence.ready, cadence.readiness.launchable],
      ['Overview', overview.queue, overview.launchable],
    ]) {
      assert.equal(count, expected, name);
      assert.equal(rows.length, 5);
      for (const unit of rows) {
        const entry = list[unit.id];
        assert.equal(unit.decision === 'launchable', entry.launchable, name + ' ' + unit.id);
        if (!entry.launchable) assert.ok(unit.blockers.includes(entry.why), entry.why);
      }
    }
    assert.deepEqual(w.calls, [], 'reading the views must never launch a job');
    return belt;
  }
  const before = await read(1);
  w.feature('RD-2');
  const after = await read(2);
  assert.equal(after.generatedAt, before.generatedAt, 'one raw reading');
  assert.equal(byId(before.units)['RD2-A'].decision, 'blocked');
  assert.equal(byId(after.units)['RD2-A'].decision, 'launchable');
  w.write('ops/units/RD3-A/brief.md', '# Ready\nwork-kind: fix-round\nmodel: sonnet\n');
  const fixed = await read(3);
  assert.equal(fixed.generatedAt, before.generatedAt);
  assert.deepEqual(byId(fixed.units)['RD3-A'].briefLacks, []);
});

test('a stalled project check releases the Fleet response and leaves placement unknown', { timeout: 2000 }, async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const req = { app: { locals: { checkReadyUnits: () => pending } } };
  const raw = { readiness: { launchable: 1 }, ready: [{ id: 'test-job', lane: 'test', column: 'ready', decision: 'launchable' }] };
  const read = await projectReadiness(req, raw, 'ready', { timeoutMs: 25 });
  assert.equal(read.readiness.launchable, null);
  assert.equal(read.ready[0].decision, 'unknown');
  assert.match(read.ready[0].blocker, /did not finish in time/);
  finish({ sources: { readable: true }, entries: [{ id: 'test-job', lane: 'test', launchable: true }] });
  assert.equal((await projectReadiness(req, raw, 'ready')).readiness.launchable, 1);
  assert.equal(read.ready[0].decision, 'unknown');
});
