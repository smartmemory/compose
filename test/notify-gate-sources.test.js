/**
 * notify-gate-sources.test.js — COMP-SUBAPP-ATTENTION-1 (row 307): Stratum's waiting gates and Compose's pending gates reach
 * the cockpit inbox through the host attention sink (subappHost.js), as typed rows ranked with Cadence's by `collect`.
 * Pure: fake clients and fake gates only, no server, no network; nothing here resolves, approves or dismisses a gate.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';

import { createAttentionSink } from '../src/components/cockpit/subappHost.js';
import {
  stratumGateRows, composeGateRows, mergeGateRows, publishComposeGates, pollStratumGates, startStratumGatePoller,
  STRATUM_LABEL, COMPOSE_LABEL, lastBuildStart,
} from '../src/components/cockpit/notify/gatePublishers.js';
import { collect, chipLabel, chipState, sinkAdapter, rowTarget, attentionList, waitingApprovals } from '../src/components/cockpit/notify/notifyLogic.js';
import { releaseKeys } from '../src/components/cockpit/notify/notifyState.js';

const schema = JSON.parse(readFileSync(new URL('../contracts/subapp-host.schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv({ strict: false, allErrors: true });
ajv.compile(schema);
const validRow = ajv.getSchema(`${schema.$id}#/definitions/inboxRow`);

const NOW = Date.parse('2026-11-03T20:00:00Z');
const ago = (s) => new Date(NOW - s * 1000).toISOString();
// A real PendingGate shape (stratum/ui/src/data-client.ts:150-175), token and all: the rows must never carry it.
const pg = (runId, stepId, extra = {}) => ({
  runId, flowName: 'build', stepId, gateToken: `tok-${runId}-${stepId}`, onApprove: 'next', onRevise: 'back', onKill: null,
  round: 0, maxRounds: 3, reviseEndsRun: false, waitingSince: ago(600), ...extra,
});
// A vision-store gate as created (server/vision-routes.js:986-1001).
const cg = (flowId, stepId, extra = {}) => ({
  id: `${flowId}:${stepId}:1`, flowId, stepId, round: 1, itemId: 'item-1', status: 'pending', createdAt: ago(120), ...extra,
});
const quiet = () => {};
// FU-2: the workspace a Compose publish is scoped to, and one sink answer as the sink records it.
const WS = 'ws-1';
const ANS = (source, scope = null) => ({ source, scope, at: NOW });
const up = (value) => ({ value, error: null });
const CADENCE = up({ alerts: [{ name: 'seat2 5h', state: 'tripped', value: 97, trip: 95 }] });
// Every other source answered and empty, so `unknown` holds only what the sink says.
const FLEET = { sources: { sm_status: up({ queue: up([]), sessions: up([]), df: up({ free_gb: 500 }) }) } };
const ALL = { fleet: FLEET, outage: up({ state: 'ok' }), attention: up({ alerts: [] }), review: up({ reviewMaxH: 24, inReview: [] }) };

describe('mappers', () => {
  test('Stratum PendingGate -> typed rows that validate, keyed by run and step, aged from waitingSince, no token', () => {
    const { rows, dropped } = stratumGateRows([pg('run-a', 'review'), pg('run-b', 'ship', { waitingSince: null, round: 2 })], NOW);
    assert.equal(dropped, 0);
    for (const r of rows) assert.ok(validRow(r), JSON.stringify(validRow.errors));
    assert.deepEqual(rows.map((r) => [r.key, r.kind, r.severity, r.since, r.runId, r.stepId, r.action]), [
      ['stratum-gate:run-a:review:0', 'stratum-gate', 'warn', 600, 'run-a', 'review', 'stratum'],
      ['stratum-gate:run-b:ship:2', 'stratum-gate', 'warn', null, 'run-b', 'ship', 'stratum'],
    ]);
    assert.ok(rows.every((r) => !('gateToken' in r) && !JSON.stringify(r).includes('tok-')));
  });

  test('A07-X13: an approval nobody waits for is no row, and is not counted as unreadable', () => {
    const { rows, dropped } = stratumGateRows([pg('run-a', 'ship'), pg('run-b', 'ship', { stopped: 'Start New again.' })], NOW);
    assert.deepEqual([rows.map((r) => r.runId), dropped], [['run-a'], 0]);
  });

  test('A05-F3: a Stratum gate row names its project, or says none was recorded', () => {
    const { rows } = stratumGateRows([pg('run-a', 'ship', { project: { root: '/w/side-desk', name: 'side-desk' } }), pg('run-b', 'ship')], NOW);
    assert.deepEqual(rows.map((r) => r.detail.split(' · ').at(-1)), ['side-desk', 'project not recorded']);
    assert.ok(rows.every((r) => validRow(r)), JSON.stringify(validRow.errors));
  });

  test('A02-N2: a Stratum gate row says that nothing is broken and what a person can do', () => {
    const { rows } = stratumGateRows([pg('run-a', 'ship', { flowName: 'wave-7' }), pg('run-b', 'ship', { round: 2 })], NOW);
    assert.equal(rows[0].title, 'wave-7: the step "ship" needs approval');
    assert.match(rows[0].detail, /^Nothing has failed\. The run goes on when you approve the step, or you send it back or stop the run/);
    assert.match(rows[1].detail, /round 2/);
  });

  test('a PendingGate with no run or step id is counted as dropped, never keyed "undefined"', () => {
    const { rows, dropped } = stratumGateRows([pg('run-a', 'review'), { ...pg('x', 'y'), runId: '' }, { flowName: 'f' }], NOW);
    assert.deepEqual(rows.map((r) => r.key), ['stratum-gate:run-a:review:0']);
    assert.equal(dropped, 2);
  });

  test('Compose gates -> rows for the pending ones only (DashboardView rule), aged from createdAt else null, no token', () => {
    const gates = [
      cg('flow-1', 'design'),
      cg('flow-2', 'plan', { createdAt: undefined }),
      cg('flow-3', 'ship', { status: 'resolved', resolvedAt: ago(5) }),
    ];
    const rows = composeGateRows(gates, { items: [{ id: 'item-1', title: 'Gate sources' }], now: NOW, scope: WS });
    for (const r of rows) assert.ok(validRow(r), JSON.stringify(validRow.errors));
    assert.deepEqual(rows.map((r) => [r.key, r.kind, r.since, r.gateId, r.title]), [
      ['compose-gate@ws-1/flow-1%3Adesign%3A1', 'compose-gate', 120, 'flow-1:design:1', 'Gate sources: design waiting'],
      ['compose-gate@ws-1/flow-2%3Aplan%3A1', 'compose-gate', null, 'flow-2:plan:1', 'Gate sources: plan waiting'],
    ]);
    assert.ok(rows.every((r) => !('gateToken' in r)));
  });
});

describe('one row per gate', () => {
  test('a Stratum gate matching a pending Compose gate (runId=flowId, stepId) leaves one row, the Compose one, marked as a Stratum flow gate', () => {
    const rows = [
      ...stratumGateRows([pg('flow-1', 'design'), pg('flow-9', 'qa')], NOW).rows,
      ...composeGateRows([cg('flow-1', 'design')], { now: NOW, scope: WS }),
    ];
    const merged = mergeGateRows(rows);
    assert.deepEqual(merged.map((r) => r.key), ['stratum-gate:flow-9:qa:0', 'compose-gate@ws-1/flow-1%3Adesign%3A1']);
    const c = merged.find((r) => r.kind === 'compose-gate');
    assert.equal(c.stratumRunId, 'flow-1');
    assert.match(c.detail, /^Stratum flow gate/);
    // ...and through the sink and collect, the same: one row for the pair.
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    sink.publish('stratum', stratumGateRows([pg('flow-1', 'design')], NOW).rows);
    publishComposeGates(sink, { gates: [cg('flow-1', 'design')], connected: true, scope: WS, now: NOW });
    assert.deepEqual(collect({ ...ALL, sink: sink.readState() }, NOW).rows.map((r) => r.key), ['compose-gate@ws-1/flow-1%3Adesign%3A1']);
  });
});

describe('no silent degradation', () => {
  test('a rejecting listGates keeps the last good rows and names "stratum gates" unknown, never zero gates', async () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    const warnings = [];
    await pollStratumGates({ client: { listGates: async () => [pg('run-a', 'review')] }, sink, warn: (m) => warnings.push(m), now: () => NOW });
    assert.deepEqual(collect({ ...ALL, sink: sink.readState() }, NOW).unknown, []);
    await pollStratumGates({ client: { listGates: async () => { throw new Error('HTTP 502'); } }, sink, warn: (m) => warnings.push(m), now: () => NOW });
    const c = collect({ ...ALL, sink: sink.readState() }, NOW);
    assert.deepEqual(c.rows.map((r) => r.key), ['stratum-gate:run-a:review:0']);
    assert.deepEqual(c.unknown, [STRATUM_LABEL]);
    assert.notEqual(chipState(c).state, 'all-clear');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /HTTP 502/);
    // A non-list answer is the same lost source.
    await pollStratumGates({ client: { listGates: async () => ({ gates: [] }) }, sink, warn: (m) => warnings.push(m), now: () => NOW });
    assert.deepEqual(collect({ ...ALL, sink: sink.readState() }, NOW).unknown, [STRATUM_LABEL]);
    // The next good read clears the mark and replaces the rows.
    await pollStratumGates({ client: { listGates: async () => [] }, sink, warn: quiet, now: () => NOW });
    assert.deepEqual(collect({ ...ALL, sink: sink.readState() }, NOW), { rows: [], cleared: [], unknown: [], defaults: [], answered: [ANS('stratum')] });
  });

  test('a rejecting first read (no rows yet) is "Alerts unknown", not "All clear"', async () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    await pollStratumGates({ client: { listGates: async () => { throw new Error('down'); } }, sink, warn: quiet, now: () => NOW });
    assert.equal(chipState(collect({ ...ALL, sink: sink.readState() }, NOW)).state, 'unknown');
  });

  test('a disconnected store keeps the last Compose rows and names "compose gates" unknown', () => {
    const sink = createAttentionSink({ warn: assert.fail, now: () => NOW });
    publishComposeGates(sink, { gates: [cg('flow-1', 'design')], connected: true, scope: WS, now: NOW });
    publishComposeGates(sink, { gates: [], connected: false, now: NOW });
    const c = collect({ ...ALL, sink: sink.readState() }, NOW);
    assert.deepEqual(c.rows.map((r) => r.key), ['compose-gate@ws-1/flow-1%3Adesign%3A1']);
    assert.deepEqual(c.unknown, [COMPOSE_LABEL]);
    publishComposeGates(sink, { gates: [], connected: true, scope: WS, now: NOW });
    assert.deepEqual(collect({ ...ALL, sink: sink.readState() }, NOW).unknown, []);
  });

  test('Stratum absent: a never-started poller is no source at all, and stop() removes a started one (not unknown, not polled again)', async () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    publishComposeGates(sink, { gates: [], connected: true, scope: WS, now: NOW });
    assert.deepEqual(collect({ ...ALL, sink: sink.readState() }, NOW).unknown, []);
    let calls = 0;
    const doc = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} };
    const client = { listGates: async () => { calls += 1; throw new Error('down'); } };
    const stop = startStratumGatePoller({ client, sink, intervalMs: 60_000, warn: quiet, doc });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(calls, 1);
    assert.deepEqual(sink.readState().unavailable, [STRATUM_LABEL]);
    stop();
    assert.deepEqual(sink.readState(), { rows: [], unavailable: [], answered: [ANS('compose-gates', WS)] });
    assert.deepEqual(collect({ ...ALL, sink: sink.readState() }, NOW).unknown, []);
  });

  test('a read in flight when the poller stops publishes nothing (the source stays gone)', async () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    let release;
    const client = { listGates: () => new Promise((r) => { release = r; }) };
    const doc = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} };
    const stop = startStratumGatePoller({ client, sink, intervalMs: 60_000, warn: quiet, doc });
    stop();
    release([pg('run-a', 'review')]);
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(sink.read(), []);
  });

  test('a hidden document polls nothing until it is shown (the cadence loop rule)', async () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    let calls = 0;
    const handlers = [];
    const doc = { visibilityState: 'hidden', addEventListener: (_e, fn) => handlers.push(fn), removeEventListener: () => {} };
    const stop = startStratumGatePoller({ client: { listGates: async () => { calls += 1; return []; } }, sink, intervalMs: 60_000, warn: quiet, doc });
    assert.equal(calls, 0);
    doc.visibilityState = 'visible';
    handlers.forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(calls, 1);
    stop();
  });
});

describe('the sink keeps its old contract', () => {
  test('rows null with an unavailable label keeps the list; a list with the label replaces it; no label clears the mark', () => {
    const sink = createAttentionSink({ warn: assert.fail, now: () => NOW });
    const row = { key: 'k1', kind: 'stratum-gate', severity: 'warn', title: 't', sourceLabel: 'stratum gates' };
    sink.publish('stratum', [row]);
    const before = sink.readState();
    assert.equal(sink.readState(), before, 'stable object between publishes');
    sink.publish('stratum', null, { unavailable: 'stratum gates' });
    assert.deepEqual(sink.readState(), { rows: [row], unavailable: ['stratum gates'], answered: [ANS('stratum')] });
    sink.publish('stratum', [], { unavailable: 'stratum gates' });
    assert.deepEqual(sink.readState(), { rows: [], unavailable: ['stratum gates'], answered: [ANS('stratum')] });
    sink.publish('stratum', []);
    assert.deepEqual(sink.readState(), { rows: [], unavailable: [], answered: [ANS('stratum')] });
  });

  test('a published row is re-aged from sinceAt at read time', () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    sink.publish('stratum', stratumGateRows([pg('run-a', 'review')], NOW).rows);
    assert.equal(sinkAdapter(sink.readState(), NOW + 3_600_000).rows[0].since, 600 + 3600);
    assert.deepEqual(sinkAdapter(undefined, NOW), { rows: [], unavailable: null });
  });
});

describe('into the inbox', () => {
  const mixed = () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    sink.publish('stratum', stratumGateRows([pg('run-a', 'review')], NOW).rows); // since 600
    publishComposeGates(sink, { gates: [cg('flow-1', 'design')], connected: true, scope: WS, now: NOW }); // since 120
    return sink;
  };

  test('Cadence attention, a Stratum gate and a Compose gate come out of collect in one ranked order', () => {
    const review = up({ reviewMaxH: 24, inReview: [{ id: 'g1', lane: 'forge', overdue: true, ageMs: 90_000_000, rows: [{}] }] });
    const c = collect({ ...ALL, attention: CADENCE, review, sink: mixed().readState() }, NOW);
    // critical first, then the older wait (larger since) first, then no age (Cadence attention, since null) last.
    assert.deepEqual(c.rows.map((r) => r.key), ['review:g1', 'stratum-gate:run-a:review:0', 'compose-gate@ws-1/flow-1%3Adesign%3A1', 'attention:seat2 5h']);
    for (const r of c.rows) assert.ok(validRow(r), JSON.stringify(validRow.errors));
  });

  test('the owner count does not move with gate rows; the gate kinds are named, never counted', () => {
    const fleet = { sources: { sm_status: up({ queue: up([{ id: 'q1', by: 'ops-main', text: 'QUESTION: ship? (a) yes (b) no', age: 60 }]), sessions: up([]), df: up({ free_gb: 500 }) }) } };
    const without = chipState(collect({ ...ALL, fleet, attention: CADENCE }, NOW));
    const withGates = chipState(collect({ ...ALL, fleet, attention: CADENCE, sink: mixed().readState() }, NOW));
    // COMP-UI-DROP-FIRST-1 item 4: the owner number is `asks`; the chip's `count` is every row, so gate rows add to it.
    assert.equal(without.asks, 1);
    assert.equal(withGates.asks, without.asks);
    assert.ok(withGates.count > without.count);
    assert.deepEqual(withGates.others, ['gates', 'Cadence']); // rank order: the aged gate rows sort above the ageless Cadence row
    assert.deepEqual(without.others, ['Cadence']);
  });

  test('each row kind routes to its room: Stratum Gates pane at run+step, the Compose gate by id, Cadence', () => {
    const c = collect({ ...ALL, attention: CADENCE, sink: mixed().readState() }, NOW);
    const t = Object.fromEntries(c.rows.map((r) => [r.kind, rowTarget(r)]));
    assert.deepEqual(t['stratum-gate'], { to: 'room', room: 'stratum', focus: { kind: 'gates', runId: 'run-a', stepId: 'review' } });
    assert.deepEqual(t['compose-gate'], { to: 'gate', id: 'flow-1:design:1', workspaceId: 'ws-1' }); // r2: Open carries its project
    assert.deepEqual(t.attention, { to: 'view', view: 'cadence' });
  });

  test('the sidebar list is the tray\'s gate and Cadence rows in collect order, and names its unknown sources only', () => {
    const fleet = { sources: { sm_status: up({ queue: up([]), sessions: up([]), df: up({ free_gb: 1 }) }) } };
    const sink = mixed();
    sink.publish('stratum', null, { unavailable: STRATUM_LABEL });
    const c = collect({ ...ALL, fleet, fleetError: 'HTTP 500', attention: CADENCE, sink: sink.readState() }, NOW);
    const list = attentionList(c);
    assert.deepEqual(list.rows.map((r) => r.key), c.rows.filter((r) => r.kind !== 'disk').map((r) => r.key));
    assert.ok(c.rows.some((r) => r.kind === 'disk'), 'the disk row stays in the tray, out of the list');
    assert.deepEqual(list.unknown, [STRATUM_LABEL]);
  });

  test('a dismissed or snoozed approval that nobody decided keeps the header from saying "All clear"', () => {
    const sink = mixed();
    const clear = (...entries) => collect({ ...ALL, sink: sink.readState() }, NOW, { v: 1, entries: Object.fromEntries(entries) });
    const [first, second] = clear().rows.map((r) => r.key);
    const dismissed = [first, { action: 'dismiss', at: ago(1) }];
    const snoozed = [second, { action: 'snooze', at: ago(1), until: ago(-3600) }];
    const both = clear(dismissed, snoozed);
    assert.deepEqual([both.rows.length, both.cleared.length], [0, 2]);
    assert.equal(chipLabel(chipState(both)), '2 approvals waiting');
    assert.equal(chipLabel(chipState(clear(dismissed))), '1 alert · gates', 'an open alert is counted as before');
    // Decided: the sources answer without them.
    sink.publish('stratum', []);
    assert.equal(chipLabel(chipState(clear(dismissed, snoozed))), '1 approval waiting');
    publishComposeGates(sink, { gates: [], connected: true, scope: WS, now: NOW });
    assert.equal(chipLabel(chipState(clear(dismissed, snoozed))), 'All clear');
  });

  test('another alert that was dismissed still reads "All clear"', () => {
    const c = collect({ ...ALL, attention: CADENCE }, NOW, { v: 1, entries: { 'attention:seat2 5h': { action: 'dismiss', at: ago(1) } } });
    assert.equal(c.cleared.length, 1);
    assert.equal(chipLabel(chipState(c)), 'All clear');
  });
});

describe('COMP-SUBAPP-ATTENTION-FU-1: the sink says which sources answered', () => {
  test('a source that published a list is in `answered`; a failed read and a retired source are not', () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    assert.deepEqual(sink.readState().answered, []);
    sink.publish('stratum', null, { unavailable: STRATUM_LABEL });
    assert.deepEqual(sink.readState().answered, [], 'a failed first read has not answered');
    sink.publish('stratum', []);
    assert.deepEqual(sink.readState().answered, [ANS('stratum')], 'an empty list is an answer');
    sink.publish('compose-gates', []);
    sink.retire('stratum');
    assert.deepEqual(sink.readState().answered, [ANS('compose-gates')]);
  });

  test('stop() retires the Stratum source, so a stopped poller is not an answer', async () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    const doc = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} };
    const stop = startStratumGatePoller({ client: { listGates: async () => [] }, sink, intervalMs: 60_000, warn: quiet, doc });
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(sink.readState().answered, [ANS('stratum')]);
    stop();
    assert.deepEqual(sink.readState().answered, []);
  });

  test('collect returns the sink\'s `answered` as `collected.answered`', () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    sink.publish('stratum', []);
    assert.deepEqual(collect({ ...ALL, sink: sink.readState() }, NOW).answered, [ANS('stratum')]);
    assert.deepEqual(collect(ALL, NOW).answered, []);
  });
});

describe('COMP-SUBAPP-ATTENTION-FU-1: a dismissed gate row is released when its source answered without it', () => {
  const dismissed = (...keys) => ({ v: 1, entries: Object.fromEntries(keys.map((k) => [k, { action: 'dismiss', at: ago(60) }])) });
  const SKEY = 'stratum-gate:run-a:review:0';
  const CKEY = 'compose-gate@ws-1/flow-1%3Adesign%3A1';
  const release = (sink, state) => releaseKeys(collect({ ...ALL, sink: sink.readState() }, NOW, state), state, null);

  test('stratum: released once the gate left the source, and the revised gate then shows as an open row', async () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    const state = dismissed(SKEY);
    await pollStratumGates({ client: { listGates: async () => [pg('run-a', 'review')] }, sink, warn: quiet, now: () => NOW });
    assert.deepEqual(release(sink, state), [], 'still waiting and dismissed: kept, hidden');
    assert.equal(collect({ ...ALL, sink: sink.readState() }, NOW, state).rows.length, 0);
    await pollStratumGates({ client: { listGates: async () => [] }, sink, warn: quiet, now: () => NOW });
    assert.deepEqual(release(sink, state), [SKEY], 'the gate left the source: released');
    // The release clears the entry; the revised gate (same run and step) waits again and is no longer hidden.
    await pollStratumGates({ client: { listGates: async () => [pg('run-a', 'review', { round: 1 })] }, sink, warn: quiet, now: () => NOW });
    assert.deepEqual(collect({ ...ALL, sink: sink.readState() }, NOW, { v: 1, entries: {} }).rows.map((r) => r.key), ['stratum-gate:run-a:review:1']); // FU-2: round 1 is its own key
  });

  test('stratum: kept while "stratum gates" is unknown', async () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    await pollStratumGates({ client: { listGates: async () => [] }, sink, warn: quiet, now: () => NOW });
    await pollStratumGates({ client: { listGates: async () => { throw new Error('down'); } }, sink, warn: quiet, now: () => NOW });
    assert.deepEqual(sink.readState().answered, [ANS('stratum')]);
    assert.deepEqual(release(sink, dismissed(SKEY)), []);
  });

  test('stratum: kept while Stratum is absent (never published)', () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    publishComposeGates(sink, { gates: [], connected: true, scope: WS, now: NOW });
    assert.deepEqual(release(sink, dismissed(SKEY)), []);
  });

  test('stratum: kept when Stratum answered and was then stopped', async () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    const doc = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} };
    const stop = startStratumGatePoller({ client: { listGates: async () => [] }, sink, intervalMs: 60_000, warn: quiet, doc });
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(release(sink, dismissed(SKEY)), [SKEY], 'while it runs, an empty answer releases');
    stop();
    assert.deepEqual(release(sink, dismissed(SKEY)), []);
  });

  test('compose: released when the source answered without the key, kept while "compose gates" is unknown', () => {
    const sink = createAttentionSink({ warn: quiet, now: () => NOW });
    const state = dismissed(CKEY);
    publishComposeGates(sink, { gates: [cg('flow-1', 'design')], connected: true, scope: WS, now: NOW });
    assert.deepEqual(release(sink, state), [], 'still pending and dismissed: kept');
    publishComposeGates(sink, { gates: [], connected: true, scope: WS, now: NOW });
    assert.deepEqual(release(sink, state), [CKEY]);
    publishComposeGates(sink, { gates: [], connected: false, now: NOW });
    assert.deepEqual(release(sink, state), []);
  });
});

describe('COMP-UI-GATES-IN-DRAWER-1 (#13): Compose gate rows older than the last build are left out', () => {
  test('lastBuildStart: the newer of the active build record and the newest history row; null with neither', () => {
    assert.equal(lastBuildStart(null, []), null);
    assert.deepEqual(lastBuildStart({ startedAt: ago(500), flowId: 'fa' }, [{ startedAt: ago(9000), flowId: 'fh' }]), { at: ago(500), flowId: 'fa', live: false });
    assert.equal(lastBuildStart({ startedAt: ago(500), flowId: 'fa', status: 'running' }, []).live, true, 'fix r1 (M6): a running build is live');
    assert.deepEqual(lastBuildStart(null, [{ startedAt: ago(9000), flowId: 'old' }, { startedAt: ago(700), flowId: 'new' }, { startedAt: 'x' }]), { at: ago(700), flowId: 'new', live: false });
  });

  test('one row table: which pending gates reach the drawer given the last build', () => {
    const last = { at: ago(1000), flowId: 'cur' };
    const rows = [
      { name: 'created before the last build: left out', g: cg('old', 's', { createdAt: ago(9_300_000) }), lastBuild: last, kept: false },
      { name: 'created after the last build started: kept', g: cg('later', 's', { createdAt: ago(100) }), lastBuild: last, kept: true },
      // Fix r1 (M6): the same flow keeps an older gate only while that build is live (a resumed build waits on it).
      { name: "the last build's own older gate, build ended: left out (G3)", g: cg('cur', 's', { createdAt: ago(5000) }), lastBuild: last, kept: false },
      { name: "the last build's own older gate, build live: kept", g: cg('cur', 's', { createdAt: ago(5000) }), lastBuild: { ...last, live: true }, kept: true },
      { name: 'no readable time: kept (cannot be judged)', g: cg('nt', 's', { createdAt: undefined }), lastBuild: last, kept: true },
      { name: 'no build known: kept', g: cg('old', 's', { createdAt: ago(9_300_000) }), lastBuild: null, kept: true },
    ];
    for (const r of rows) {
      const out = composeGateRows([r.g], { scope: WS, now: NOW, lastBuild: r.lastBuild });
      assert.equal(out.length, r.kept ? 1 : 0, r.name);
    }
  });

  test('Decisions keeps the older unplaced approval without issuing a fresh alert', () => {
    const sink = createAttentionSink();
    const gates = [cg('unplaced', 's', { itemId: null, createdAt: ago(2000) })];
    const read = () => ({ ...collect({ ...ALL, sink: sink.readState() }, NOW), workspace: { id: WS } });
    publishComposeGates(sink, { gates, connected: true, scope: WS, now: NOW, lastBuild: { at: ago(1000), flowId: 'later' } });
    const current = read();
    assert.equal(current.rows.filter(r => r.kind === 'compose-gate').length, 0);
    assert.equal(chipState(current).count, current.rows.length);
    assert.deepEqual(waitingApprovals(current).rows.filter(r => r.kind === 'compose-gate').map(r => r.gateId), ['unplaced:s:1']);
    assert.equal(waitingApprovals({ ...current, workspace: { id: 'next' } }).rows.some(r => r.gateId === 'unplaced:s:1'), false);
    publishComposeGates(sink, { gates: [], connected: true, scope: 'next', now: NOW });
    assert.equal(waitingApprovals(read()).rows.some(r => r.gateId === 'unplaced:s:1'), false);
  });

  test('the chip count follows: a stale gate is neither a row nor counted', () => {
    const sink = createAttentionSink();
    const gates = [cg('old', 's', { createdAt: ago(9_300_000) }), cg('fresh', 's', { createdAt: ago(60) })];
    publishComposeGates(sink, { gates, connected: true, scope: WS, now: NOW, lastBuild: { at: ago(1000), flowId: null } });
    const collected = collect({ ...ALL, sink: sink.readState() }, NOW);
    const gateRows = collected.rows.filter((r) => r.kind === 'compose-gate');
    assert.deepEqual(gateRows.map((r) => r.gateId), ['fresh:s:1']);
    assert.equal(chipState(collected).count, collected.rows.length);
  });
});

describe('Which approvals belong in Decisions for this project', () => {
  const workspace = { id: 'desk', root: '/work/desk' };
  const gates = stratumGateRows([
    pg('home', 'design', { approvalProject: { placement: 'here', kind: 'folder' }, project: { name: 'desk', root: '/work/desk/', internal: 'omit' } }),
    pg('module', 'build', { approvalProject: { placement: 'here', kind: 'folder' }, project: { name: 'parts', root: '/work/desk/parts' } }),
    pg('alike', 'review', { approvalProject: { placement: 'elsewhere', kind: 'folder' }, project: { name: 'desk', root: '/elsewhere/desk' } }),
    pg('prefix', 'review', { approvalProject: { placement: 'elsewhere', kind: 'folder' }, project: { name: 'desk2', root: '/work/desk2' } }),
    pg('unknown', 'qa'), pg('name-only', 'ship', { project: { name: 'desk' } }),
  ], NOW).rows;
  test('project names alone cannot assign gates, and clearing an alert cannot hide a gate', () => {
    const a = waitingApprovals({ rows: gates.slice(1), cleared: [gates[0]], workspace });
    assert.deepEqual(a.rows.map(r => r.runId), ['module', 'home']);
    assert.deepEqual(a.other.map(r => r.runId), ['alike', 'prefix', 'unknown', 'name-only']);
    assert.deepEqual(a.other.map(r => r.placement), ['elsewhere', 'elsewhere', 'unknown', 'unknown']);
    assert.equal(gates.some(g => /tok-|omit|your approval/.test(JSON.stringify(g))), false);
    assert.deepEqual(waitingApprovals({ rows: gates, workspace: null }).rows, []);
  });
  test('a missing or malformed placement cannot be inferred from a matching folder', () => {
    const rows = stratumGateRows([undefined, { placement: 'here', kind: 'invalid' }, { placement: 'unverified' }]
      .map((approvalProject, i) => pg('no-proof-' + i, 'step', { project: workspace, approvalProject }))).rows;
    const result = waitingApprovals({ rows, workspace });
    assert.deepEqual(result.rows, []);
    assert.deepEqual(result.other.map(r => r.placement), ['unknown', 'unknown', 'unknown']);
  });
  test('a project switch reassigns the same open rows without mutating their source', () => {
    const current = composeGateRows([cg('flow', 'step')], { scope: 'desk' })[0];
    const other = composeGateRows([cg('flow', 'step')], { scope: 'different' })[0];
    const rows = [current, other, ...gates];
    const a = waitingApprovals({ rows, workspace });
    assert.equal(a.rows[0], current);
    assert.equal(a.other[0].key, other.key);
    // The poller retires the old page’s response and reads the next one.
    const refreshed = gates.map(row => ({
      ...row, approvalProject: { placement: row.runId === 'alike' ? 'here' : 'elsewhere', kind: 'folder' },
    }));
    const next = waitingApprovals({ rows: [current, other, ...refreshed], workspace: { id: 'different', root: '/elsewhere/desk' } });
    assert.deepEqual(next.rows, [other, refreshed[2]]);
    assert.deepEqual(waitingApprovals({ rows, workspace }).rows, a.rows);
    assert.equal(next.other[0].key, current.key);
    assert.equal(rows.some(r => 'placement' in r), false);
    assert.equal(waitingApprovals({ rows: [{ ...current, gateRef: { workspaceId: 'desk' } }], workspace }).rows.length, 0);
  });
});

test('a path with parent segments or a mismatched gate identity cannot establish a personal decision', () => {
  const workspace = { id: 'desk', root: '/home/desk' };
  const gate = composeGateRows([cg('run', 'qa')], { scope: workspace.id })[0];
  const rows = [
    ...stratumGateRows([pg('outside', 'qa', { project: { root: '/home/desk/../other' } })]).rows,
    { ...gate, gateId: 'a-different-id' },
    { ...gate, gateRef: { workspaceId: workspace.id, gateId: 'a-different-id' } },
    { ...gate, gateRef: { workspaceId: 'other', gateId: gate.gateId } },
  ];
  assert.equal(waitingApprovals({ rows, workspace }).rows.length, 0);
  assert.equal(waitingApprovals({ rows, workspace }).other.length, 4);
  const pending = waitingApprovals({ rows: [gate], workspace: null });
  assert.deepEqual(pending.other, []);
  assert.deepEqual(pending.unplaced, [gate]);
  assert.ok(pending.unread.includes('the open project'));
});
