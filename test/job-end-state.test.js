/** job-end-state.test.js (A08-G1, A08-Nb): a job that was stopped or ended is shown so in Flow, Board, Day and the lane drawer, soon. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildUnitIndex } from '../lib/unit-index.js';
import { buildRibbon } from '../lib/ribbon-feed.js';
import { jobsOf } from '../lib/unit-record.js';
import { attachRibbonRoutes } from '../server/ribbon-routes.js';
import { attachUnitIndexRoutes } from '../server/unit-index-routes.js';
import { buildLookData, LOOK_STATES } from '../src/components/cockpit/ops/lookData.js';
import { nowLine } from '../src/components/ribbon/lane/laneLogic.js';
import { when } from '../src/components/ribbon/ribbonLayout.js';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const START = NOW - 3_600_000;
const END = NOW - 600_000;
const sec = (t) => Math.floor(t / 1000);
const HOUR = 3_600_000;

/** One lane with one started unit; `jobs` = [{label, started, exit}] written as the launcher writes them. */
function world(t, jobs, row = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'job-end-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const w = { dir, queuesDir: join(dir, 'queues'), unitsDir: join(dir, 'units'), statusRoot: join(dir, 'status') };
  mkdirSync(w.queuesDir); mkdirSync(w.statusRoot); mkdirSync(join(w.unitsDir, 'U-1'), { recursive: true });
  writeFileSync(join(w.queuesDir, 'forge-units.json'), JSON.stringify([{ id: 'U-1', title: 'Unit one', state: 'authoring',
    ready_at: new Date(START - 60_000).toISOString(), dispatched_at: new Date(START).toISOString(), ...row }]));
  w.job = ({ label, started = START, exit }) => {
    writeFileSync(join(w.unitsDir, 'U-1', `${label}.job.json`), JSON.stringify({ label, unit: 'U-1', started_ts: sec(started) }));
    if (exit) writeFileSync(join(w.unitsDir, 'U-1', `${label}.exit`), exit);
  };
  jobs.forEach(w.job);
  w.warned = [];
  w.index = () => buildUnitIndex({ warn: (text) => w.warned.push(text), queuesDir: w.queuesDir, unitsDir: w.unitsDir, statusRoot: w.statusRoot, now: NOW, withEvents: true });
  return w;
}

const flowItem = (index) => buildLookData(index, { now: NOW, offsetMin: 0 }).days.at(-1).items[0];
const lane = (index) => buildRibbon({ from: NOW - 6 * HOUR, to: NOW + HOUR, now: NOW, units: index.units, warn: () => {} }).lanes[0];

for (const [name, code, state, words] of [
  ['stopped', 'stopped', 'stopped', 'stopped by a person'],
  ['failed', '3', 'failed', 'ended with an error'],
  ['ended', '0', 'worked', 'ended'],
]) {
  test(`a job that ${name}: Flow, Board, Day and the lane drawer say so, none says it runs`, async (t) => {
    const w = world(t, [{ label: 'j1', exit: `${code} ${sec(END)}` }]);
    const index = await w.index();
    const item = flowItem(index);
    assert.equal(item.state, state);
    assert.notEqual(LOOK_STATES[item.state].label, 'running');
    assert.equal(item.since, END);
    const l = lane(index);
    assert.equal(l.current, null);
    const span = l.spans.find((s) => s.job === 'authoring');
    assert.deepEqual([span.start, span.end, span.open], [new Date(START).toISOString(), new Date(END).toISOString(), false]);
    assert.ok(span.why.includes(words), span.why);
    assert.equal(nowLine(l, true, NOW), `nothing running. Unit one ${words === 'ended' ? 'ended' : words} at ${when(new Date(END).toISOString(), NOW)}`);
  });
}

test('a running job, and one started again after a stop, stay running', async (t) => {
  const w = world(t, [{ label: 'j1' }]);
  assert.equal(flowItem(await w.index()).state, 'running');
  w.job({ label: 'j1', exit: `stopped ${sec(START + 60_000)}` });
  w.job({ label: 'j2', started: START + 120_000 });
  const index = await w.index();
  assert.equal(flowItem(index).state, 'running');
  assert.equal(lane(index).current.id, 'U-1');
});

test('an end from before this start, and a relaunch by the launcher, are no end of it', async (t) => {
  const old = world(t, [{ label: 'j1', started: START - HOUR, exit: `stopped ${sec(START - 1800_000)}` }]);
  assert.equal(flowItem(await old.index()).state, 'running');
  const again = world(t, [{ label: 'j1', exit: `relaunch ${sec(END)}` }]);
  assert.equal(flowItem(await again.index()).state, 'running');
});

test('a held unit stays held when its job was stopped; an unreadable job record is said, not read as an end', async (t) => {
  const held = world(t, [{ label: 'j1', exit: `stopped ${sec(END)}` }], { state: 'held' });
  assert.equal(flowItem(await held.index()).state, 'held');
  const bad = world(t, []);
  writeFileSync(join(bad.unitsDir, 'U-1', 'j1.job.json'), '{');
  const index = await bad.index();
  assert.equal(flowItem(index).state, 'running');
  assert.ok(bad.warned.some((x) => x.includes('U-1: a job record')), JSON.stringify(bad.warned));
});

test("the unit's record says who stopped the job", () => {
  const [job] = jobsOf([{ label: 'j1', started_ts: sec(START) }], { j1: `stopped ${sec(END)}` });
  assert.equal(job.status, 'stopped by a person');
});

/** The routes the views read, on one app without a server; the clock is the test's. */
function views(t, w) {
  const clock = { now: NOW };
  const handlers = {};
  const app = { locals: {}, get: (path, h) => { handlers[path] = h; }, post() {} };
  const env = { COMPOSE_UNIT_INDEX_UNITS_DIR: w.unitsDir, COMPOSE_UNIT_INDEX_STATUS_ROOT: w.statusRoot, COMPOSE_LAUNCH_EVENTS_ROOT: w.dir, COMPOSE_HOP_GOVERNOR_LOG: join(w.dir, 'hop.log') };
  const sources = { queuesDir: w.queuesDir, statusDir: join(w.statusRoot, 'out'), extra: [] };
  const opts = { env, sources, now: () => clock.now, warn: () => {}, info: () => {} };
  attachUnitIndexRoutes(app, { ...opts, getRoot: () => w.dir });
  attachRibbonRoutes(app, { env, deps: { ...opts, dataDir: () => w.dir, projectRoot: () => w.dir, eta: async () => null, loadSnapshots: async () => [], loadOwnerQueue: async () => [],
    loadGateLog: async () => [], loadSeats: async () => ({ seats: [] }), loadOutage: async () => null, loadLaunchEvents: async () => [],
    projects: () => ({ projects: [], errors: [] }), ledger: { get: async () => ({ value: [] }), rows: (v) => v } } });
  const get = async (path, query = {}) => {
    let body;
    const res = { set() { return res; }, status() { return res; }, json(b) { body = b; } };
    await handlers[path]({ query, headers: {}, socket: { localPort: 1 } }, res);
    return body;
  };
  const window = { from: new Date(NOW - 6 * HOUR).toISOString(), to: new Date(NOW + HOUR).toISOString() };
  return { app, clock, day: async () => (await get('/api/ribbon', window)).lanes[0], flow: async () => flowItem(await get('/api/units/index')) };
}

test('a start and an end reach Day, the lane drawer and Flow within half a minute, not six', async (t) => {
  const w = world(t, [], { dispatched_at: undefined, state: 'ready' });
  const v = views(t, w);
  assert.equal((await v.day()).current, null);
  assert.equal((await v.flow()).state, 'queued');
  writeFileSync(join(w.queuesDir, 'forge-units.json'), JSON.stringify([{ id: 'U-1', title: 'Unit one', state: 'authoring', dispatched_at: new Date(START).toISOString() }]));
  w.job({ label: 'j1' });
  v.clock.now += 30_000;
  assert.equal((await v.day()).current?.id, 'U-1');
  assert.equal((await v.flow()).state, 'running');
  w.job({ label: 'j1', exit: `0 ${sec(END)}` });
  v.clock.now += 30_000;
  assert.equal((await v.day()).current, null);
  assert.equal((await v.flow()).state, 'worked');
});

test('after a stop in this Compose the next read of every view has it at once', async (t) => {
  const w = world(t, [{ label: 'j1' }]);
  const v = views(t, w);
  assert.equal((await v.day()).current.id, 'U-1');
  assert.equal((await v.flow()).state, 'running');
  w.job({ label: 'j1', exit: `stopped ${sec(END)}` });
  for (const forget of v.app.locals.workChanged ?? []) forget();
  assert.equal((await v.day()).current, null);
  assert.equal((await v.flow()).state, 'stopped');
});
