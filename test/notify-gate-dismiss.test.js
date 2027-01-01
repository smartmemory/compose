/**
 * notify-gate-dismiss.test.js — COMP-V2-ACCEPTANCE-FIXES-1 (A08-F3): a review or gate alert can be acknowledged, snoozed,
 * dismissed and brought back like a question, through the real store and the page's own adapters. The source is only read:
 * the alert comes back when the source changes. An answered question keeps its answer through every one of those writes.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNotifyStateStore } from '../server/notify-state-routes.js';
import { chipLabel, chipState, collect, waitingRows } from '../src/components/cockpit/notify/notifyLogic.js';
import { COMPOSE_SOURCE, STRATUM_SOURCE, composeGateRows, stratumGateRows } from '../src/components/cockpit/notify/gatePublishers.js';
import { answeredFold, answeredOf, clearMeta, releaseKeys } from '../src/components/cockpit/notify/notifyState.js';

const NOW = Date.parse('2026-12-24T04:00:00Z');
const iso = (h) => new Date(NOW + h * 3_600_000).toISOString();
const up = (value) => ({ value, error: null });
const FLEET = { sources: { sm_status: up({ queue: up([]), sessions: up([]), df: up({ free_gb: 500 }) }) } };
const group = (extra = {}) => ({ id: 'g1', lane: 'web', rows: ['U-1', 'U-2'], dispatchedAt: iso(-30), ageMs: 30 * 3_600_000, overdue: true, ...extra });
const composeGate = (extra = {}) => ({ id: 'flow-1:design:1', flowId: 'flow-1', stepId: 'design', round: 1, itemId: 'i1', status: 'pending', createdAt: iso(-2), summary: 'Plan is ready', ...extra });
const stratumGate = (extra = {}) => ({ runId: 'run-a', flowName: 'build', stepId: 'review', round: 0, waitingSince: iso(-3), ...extra });
const WS = 'ws-1';

/** What the page collects from one state of the sources. `null` for a source = it answered with nothing. */
function page({ review = null, compose = null, stratum = null }, state, now = NOW) {
  const sink = {
    rows: [...stratumGateRows(stratum ? [stratum] : [], now).rows, ...composeGateRows(compose ? [compose] : [], { now, scope: WS })],
    unavailable: [],
    answered: [{ source: STRATUM_SOURCE, scope: null, at: now }, { source: COMPOSE_SOURCE, scope: WS, at: now }],
  };
  return collect({ fleet: FLEET, outage: up({ state: 'ok' }), attention: up({ alerts: [] }), review: up({ reviewMaxH: 24, inReview: review ? [review] : [] }), sink }, now, state);
}

function withStore(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'notify-gate-dismiss-'));
  const clock = { now: NOW };
  try { fn(createNotifyStateStore({ file: join(dir, 's.json'), now: () => clock.now, warn: () => {} }), clock); } finally { rmSync(dir, { recursive: true, force: true }); }
}

// [name, the sources with the alert, the same alert after its source changed]
const ALERTS = [
  ['an overdue review', { review: group() }, { review: group({ rows: ['U-1', 'U-2', 'U-3'] }) }],
  ['a project approval', { compose: composeGate() }, { compose: composeGate({ summary: 'Plan changed after the review' }) }],
  ['a project approval whose file changed', { compose: composeGate() }, { compose: composeGate({ artifactChange: 'changed', artifactNow: 'new text' }) }],
  ['a project approval whose changed file changed again', { compose: composeGate({ artifactChange: 'changed', artifactNow: 'new text' }) }, { compose: composeGate({ artifactChange: 'changed', artifactNow: 'newer text' }) }],
  ['a workflow approval', { stratum: stratumGate() }, { stratum: stratumGate({ waitingSince: iso(-1) }) }],
];

describe('review and gate alerts take the same actions as a question', () => {
  for (const [name, before, after] of ALERTS) {
    it(`${name}: acknowledge, snooze and dismiss are saved, hide the alert, and Restore brings it back`, () => withStore((store) => {
      const row = page(before, null).rows[0];
      for (const action of ['ack', 'snooze', 'dismiss']) {
        const out = store.apply({ key: row.key, action, ...(action === 'snooze' ? { until: iso(1) } : {}), meta: clearMeta(row, NOW) });
        assert.equal(out.ok, true, out.reason);
        const hidden = page(before, out.state);
        assert.deepEqual([hidden.rows.length, hidden.cleared.map((r) => r.cleared.action)], [0, [action]]);
        assert.equal(store.apply({ key: row.key, action: 'restore' }).ok, true);
        assert.equal(page(before, store.get()).rows.length, 1);
      }
    }));

    it(`${name}: comes back when its source changes, not when it only gets older`, () => withStore((store) => {
      const row = page(before, null).rows[0];
      const { state } = store.apply({ key: row.key, action: 'dismiss', meta: clearMeta(row, NOW) });
      const later = before.review ? { review: { ...before.review, ageMs: before.review.ageMs + 3_600_000 } } : before;
      assert.equal(page(later, state, NOW + 3_600_000).rows.length, 0);
      assert.equal(page(after, state).rows.length, 1);
    }));

    it(`${name}: when the source no longer has it the dismissal is let go, so a later one is a new alert`, () => withStore((store, clock) => {
      const row = page(before, null).rows[0];
      const { state } = store.apply({ key: row.key, action: 'dismiss', meta: clearMeta(row, NOW) });
      clock.now = NOW + 60_000;
      assert.deepEqual(releaseKeys(page(before, state, clock.now), state, []), []);
      assert.deepEqual(releaseKeys(page({}, state, clock.now), state, []), [row.key]);
      assert.equal(store.apply({ key: row.key, action: 'release' }).ok, true);
      assert.equal(page(before, store.get(), clock.now).rows.length, 1);
    }));
  }

  it('a review source that could not be read lets no dismissal go', () => withStore((store) => {
    const row = page({ review: group() }, null).rows[0];
    const { state } = store.apply({ key: row.key, action: 'dismiss', meta: clearMeta(row, NOW) });
    const lost = collect({ fleet: FLEET, outage: up({ state: 'ok' }), attention: up({ alerts: [] }), review: { value: null, error: 'down' } }, NOW, state);
    assert.deepEqual(releaseKeys(lost, state, []), []);
  }));

  it('an approval with a long name is saved too; other alerts keep the 200 limit', () => withStore((store) => {
    const long = composeGateRows([composeGate({ id: `flow/${'é'.repeat(60)}:design:1` })], { now: NOW, scope: WS })[0];
    assert.ok(long.key.length > 200);
    assert.equal(store.apply({ key: long.key, action: 'dismiss' }).ok, true);
    assert.match(store.apply({ key: `compose-gate@ws/${'x'.repeat(600)}`, action: 'dismiss' }).reason, /at most 600/);
    assert.match(store.apply({ key: `ctx:${'x'.repeat(200)}`, action: 'dismiss' }).reason, /at most 200/);
  }));
});

describe('an answered question keeps its answer', () => {
  const key = 'ask:A1';
  for (const action of ['ack', 'snooze', 'dismiss']) {
    it(`${action}, then Restore: still answered, with the same note`, () => withStore((store) => {
      store.answered(key, { answer: 'OWNER (via cockpit): (b) no', first: 'Ship it?', ts: 1790000000 });
      const note = store.get().entries[key];
      const { state } = store.apply({ key, action, ...(action === 'snooze' ? { until: iso(1) } : {}) });
      assert.equal(state.entries[key].action, action);
      assert.equal(answeredOf(state, key)?.answer, note.answer, 'it is still answered while it is out of the way');
      assert.deepEqual(answeredFold(state, [], NOW).map((r) => r.answer), [note.answer]);
      assert.deepEqual(store.apply({ key, action: 'restore' }).state.entries[key], note);
    }));
  }

  it('two actions in a row, then the question leaves the list: the answer is still there', () => withStore((store) => {
    store.answered(key, { answer: 'yes' });
    const note = store.get().entries[key];
    store.apply({ key, action: 'ack' });
    store.apply({ key, action: 'dismiss' });
    assert.deepEqual(store.apply({ key, action: 'release' }).state.entries[key], note);
  }));

  it('Restore of an answered question that was never put away keeps the answer', () => withStore((store) => {
    store.answered(key, { answer: 'yes' });
    assert.equal(store.apply({ key, action: 'restore' }).state.entries[key].answer, 'yes');
  }));
});

describe('a cleared alert is not an answer', () => {
  it('a dismissed approval or review still waits: the chip says so, and the list opened from it holds the row', () => withStore((store) => {
    for (const [source, words] of [[{ compose: composeGate() }, '1 approval waiting'], [{ stratum: stratumGate() }, '1 approval waiting'], [{ review: group() }, '1 Cadence follow-up']]) {
      const row = page(source, null).rows[0];
      store.apply({ key: row.key, action: 'dismiss', meta: clearMeta(row, NOW) });
      const now = page(source, store.get());
      assert.deepEqual([now.rows, chipState(now).state, chipLabel(chipState(now))], [[], 'waiting', words]);
      assert.deepEqual(waitingRows(now).map((r) => [r.key, r.cleared.action]), [[row.key, 'dismiss']]);
      assert.equal(chipLabel(chipState(page({}, store.get()))), 'All clear');
    }
  }));
});
