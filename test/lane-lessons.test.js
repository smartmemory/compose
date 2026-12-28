// COMP-V2-ACCEPTANCE-FIXES-1, row 064: which runs and lessons belong to a lane, and the address that carries the lane.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUrl } from '../lib/url-state.js';
import { laneEvidence, lessonsAddress, lessonsPlace } from '../src/lib/laneLessons.js';

const run = (id, featureCode, startedAt = '2026-12-01T00:00:00Z') => ({ id, featureCode, startedAt });
const lesson = (revisionId, runIds, clusterId = 'c-' + revisionId) =>
  ({ revisionId, clusterId, origins: runIds.map((runId) => ({ runId, stepId: null, at: '2026-12-01T00:00:00Z' })) });
const offer = (revisionId, runId) => ({ revisionId, clusterId: 'c-' + revisionId, runId, stepId: 's', outcome: 'held', at: '' });

test('a run is of the lane only when it names a unit of the lane exactly', () => {
  const got = laneEvidence({
    unitIds: ['A-1', 'A-2'],
    runs: [run('r1', 'A-1', '2026-12-01T00:00:00Z'), run('r2', 'A-2', '2026-12-03T00:00:00Z'), run('r3', 'A-10'), run('r4', 'a-1'), run('r5', null)],
    lessons: { revisions: [], offers: [], decisions: [] },
  });
  assert.deepEqual(got.runs.map((r) => r.id), ['r2', 'r1'], 'newest first');
  assert.equal(got.runsWithoutLane, 1, 'a run that names no work is counted, not attributed');
});

test('a lesson is of the lane when it came from, or was offered to, a run of the lane', () => {
  const got = laneEvidence({
    unitIds: ['A-1'],
    runs: [run('mine', 'A-1'), run('theirs', 'B-1'), run('nameless', null)],
    lessons: {
      inline: true,
      revisions: [lesson('from', ['mine', 'theirs']), lesson('offered', ['theirs']), lesson('other', ['theirs']),
        lesson('nameless', ['nameless']), lesson('gone', ['no-longer-stored'])],
      offers: [offer('offered', 'mine'), offer('offered', 'theirs'), offer('other', 'theirs')],
      decisions: [{ clusterId: 'c-from', kind: 'ack' }, { clusterId: 'c-other', kind: 'ack' }],
      issues: ['x'],
    },
  });
  assert.deepEqual(got.reading.revisions.map((r) => r.revisionId), ['from', 'offered']);
  assert.deepEqual(got.reading.revisions[0].origins.map((o) => o.runId), ['mine'], 'only what this lane saw');
  assert.deepEqual(got.reading.offers.map((o) => o.runId), ['mine']);
  assert.deepEqual(got.reading.decisions.map((d) => d.clusterId), ['c-from']);
  assert.equal(got.reading.inline, true);
  assert.deepEqual(got.reading.issues, ['x']);
  assert.equal(got.lessonsOfOtherLanes, 1);
  assert.equal(got.lessonsWithoutLane, 2, 'nameless or no longer stored: the lane is unknown');
});

test('the address carries lane and trend, survives inside Process and goes with the room', () => {
  const at = lessonsAddress('?view=process&other=1', { lane: 'main', trend: 'review_rounds' });
  assert.deepEqual(lessonsPlace(at), { lane: 'main', trend: 'review_rounds' });
  assert.ok(at.includes('view=process') && at.includes('other=1'));
  assert.equal(lessonsPlace('?view=process'), null);
  assert.equal(lessonsPlace(lessonsAddress(at, null)), null);
  assert.ok(lessonsAddress(at, null).includes('other=1'));
  assert.deepEqual(lessonsPlace(buildUrl({ view: 'process' }, at)), { lane: 'main', trend: 'review_rounds' });
  assert.equal(lessonsPlace(buildUrl({ view: 'fleet' }, at)), null);
});

test('a lesson of the lane keeps all its texts, and a comparison counts this lane only', () => {
  const at = (h) => `2026-12-01T0${h}:00:00Z`;
  const side = { runs: 9, held: 9, cameBack: 0, unknown: 0 };
  const got = laneEvidence({
    unitIds: ['A-1'],
    runs: [run('mine', 'A-1'), run('plain', 'A-1'), run('theirs', 'B-1')],
    lessons: { revisions: [lesson('old', ['mine'], 'c'), lesson('new', ['theirs'], 'c')], decisions: [],
      offers: [{ ...offer('old', 'mine'), offeredAt: at(1) }, { ...offer('old', 'theirs'), offeredAt: at(2) }],
      proposals: [{ clusterId: 'c', proposalId: 'p' }, { clusterId: 'x', proposalId: 'q' }],
      groups: [{ revisionId: 'old', from: at(1), to: null, minKnown: 1, tooFew: false, offered: side, without: side,
        others: [{ runId: 'plain', outcome: 'not-holding', at: at(1) }, { runId: 'elsewhere', outcome: 'held', at: at(1) }] }] },
  });
  assert.deepEqual(got.reading.revisions.map((r) => r.revisionId), ['old', 'new'], 'the text in use may be one this lane never saw');
  assert.equal(got.lessonsOfOtherLanes, 0);
  assert.deepEqual(got.reading.proposals.map((p) => p.proposalId), ['p']);
  assert.deepEqual(got.reading.groups[0].offered, { runs: 1, held: 1, cameBack: 0, unknown: 0 });
  assert.deepEqual(got.reading.groups[0].without, { runs: 1, held: 0, cameBack: 1, unknown: 0 });
});
