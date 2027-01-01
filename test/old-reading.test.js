/**
 * old-reading.test.js — COMP-V2-ACCEPTANCE-FIXES-1 (C9-G01-2): a fleet reading that is days old says nothing about now.
 * The rule (lib/reading-age.js), what counts running work, the lists of the Day page, the pills, and what GET /api/fleet says.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { FLEET_RECORD_PATHS, checkPathsAreRequired, fleetRecordEnv, isolateProcess, requireSandboxPaths } from './helpers/record-sandbox.js';
import { fleetPills, runningNow } from '../src/components/cockpit/fleetLogic.js';
import { whatCounts, whatState } from '../src/components/cockpit/what/whatRules.js';
import { withQuiet, workingNow } from '../src/components/ribbon/now/nowLists.js';
import { laneWorker, sessionsSource } from '../src/components/ribbon/lane/laneLogic.js';
import { asOfText } from '../src/components/cockpit/cost/costLogic.js';

const box = isolateProcess('old-reading-box-');
const { attachFleetRoutes, resolveFleetReaders } = await import('../server/fleet-routes.js');

const MIN = 60_000;
const now = Date.now();
const iso = (ago) => new Date(now - ago).toISOString();
const THREE_DAYS = 3 * 24 * 60 * MIN;
const panels = (generated) => ({
  generated,
  sessions: { value: [{ name: 'a-main', busy: true, ctx: 300_000 }, { name: 'b-main', busy: true }], error: null },
  jobs: { value: [{ session: 'c-main', id: 'j1', alive: true, logAge: 7200 }], error: null },
  df: { value: { free_gb: 3 }, error: null },
});
const fleet = (generated, over = {}) => ({ generated: iso(0), sources: { sm_status: { value: panels(generated), error: null, ts: now, stale: false, ...over } } });

describe('an old fleet reading', () => {
  const OLD = [
    ['a reading made three days ago, read a moment ago', fleet(iso(THREE_DAYS))],
    ['the same with its time in seconds, as sm_status prints it', fleet((now - THREE_DAYS) / 1000)],
    ['a reading over ten minutes old', fleet(iso(11 * MIN))],
    ['a kept value from an hour ago whose next read still runs', fleet(iso(60 * MIN), { ts: now - 60 * MIN, stale: true })],
  ];
  for (const [name, body] of OLD) {
    it(name + ': nobody is counted as working, and the time of the reading is known', () => {
      const r = runningNow(body, null);
      assert.deepEqual([r.busy, r.jobs, r.working, r.fleetKnown, r.text], [null, null, null, false, '']);
      const at = body.sources.sm_status.value.generated;
      assert.equal(Math.abs(r.oldAt - (typeof at === 'number' ? at * 1000 : Date.parse(at))) <= 1, true);
      assert.equal(whatCounts({ fleet: body, now }).working, null);
      assert.notEqual(whatState({ fleet: body, now, index: { units: [], asOf: iso(0) } }), 'Working, nothing landed');
      assert.equal(workingNow(body, null, null, now), null);
      assert.deepEqual(fleetPills(body), []);
    });
  }

  it('its jobs do not call a lane of today quiet, and the lanes stand in for the list of who works', () => {
    const feed = { lanes: [{ lane: 'c', current: { id: 'j1', title: 'One', since: iso(MIN) }, next: [], marks: [] }] };
    assert.equal(withQuiet(feed, fleet(iso(0))).lanes[0].quiet, 7200);
    assert.equal(withQuiet(feed, fleet(iso(THREE_DAYS))).lanes[0].quiet, undefined);
    assert.deepEqual(workingNow(fleet(iso(THREE_DAYS)), feed, null, now).map((r) => r.kind), ['lane']);
  });

  it('the drawer of a lane names no job as running and no session as there', () => {
    const lane = { lane: 'c', current: { id: 'j1', title: 'One', since: iso(MIN) }, next: [], marks: [], spans: [] };
    assert.equal(laneWorker(lane, { data: fleet(iso(0)) }, iso(0)).running, true);
    assert.equal(laneWorker(lane, { data: fleet(iso(THREE_DAYS)) }, iso(0)), null);
    const s = sessionsSource({ data: fleet(iso(THREE_DAYS)) }, 'a');
    assert.deepEqual([s.status, s.sessions.length], ['unavailable', 0]);
    assert.match(s.reason, /^the fleet reading is old \(/);
  });

  it('a reading of the last minutes counts as before, so does one that names no time', () => {
    for (const body of [fleet(iso(2 * MIN)), fleet(undefined), fleet(iso(2 * MIN), { stale: true, ts: now - 30_000 })]) {
      const r = runningNow(body, null);
      assert.deepEqual([r.busy, r.jobs, r.fleetKnown, r.oldAt ?? null], [2, 1, true, null]);
      assert.equal(fleetPills(body).length, 2);
    }
  });

  it('the seat line names the day of a reading that is not of today', () => {
    assert.match(asOfText(iso(THREE_DAYS), now), /^as of \d{1,2} [A-Z][a-z]+ \d\d:\d\d \(/);
    assert.match(asOfText(iso(0), now), /^as of \d\d:\d\d \(0m ago\)$/);
  });
});

describe('GET /api/fleet', () => {
  it('stops with the name of a record path that is missing or outside the made folder', () => {
    checkPathsAreRequired(fleetRecordEnv(box.root), box.root, FLEET_RECORD_PATHS);
  });

  for (const [name, ago, stale] of [['of three days ago', THREE_DAYS, true], ['of now', 0, false]]) {
    it('a reading ' + name + ': stale is ' + stale + ', on every request', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'old-reading-'));
      const sm = join(dir, 'sm.mjs');
      writeFileSync(sm, 'console.log(' + JSON.stringify(JSON.stringify({ generated: iso(ago), sources: panels(iso(ago)) })) + ')');
      chmodSync(sm, 0o755);
      const env = requireSandboxPaths({
        ...fleetRecordEnv(dir), PATH: process.env.PATH, HOME: dir, COMPOSE_FLEET_PYTHON: process.execPath, COMPOSE_FLEET_SM_STATUS: sm,
        COMPOSE_FLEET_STRATUM_BIN: join(dir, 'none'), COMPOSE_FLEET_CADENCE_SHADOW: join(dir, 'none.jsonl'),
      }, dir, FLEET_RECORD_PATHS);
      const app = express();
      attachFleetRoutes(app, { env, readers: resolveFleetReaders(env), warn: () => {}, info: () => {} });
      const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
      try {
        for (let i = 0; i < 2; i++) {
          const { sources: { sm_status: got } } = await (await fetch(`http://127.0.0.1:${server.address().port}/api/fleet`)).json();
          assert.equal(got.error, null);
          assert.equal(got.value.sessions.value.length, 2);
          assert.equal(got.stale, stale);
        }
      } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
    });
  }
});
