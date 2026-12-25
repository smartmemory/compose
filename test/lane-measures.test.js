import test from 'node:test';
import assert from 'node:assert/strict';
import { countKinds, rowMeasures, sumMeasures, MIN_KNOWN } from '../lib/lane-measures.js';

const at = (time) => '2026-12-21T' + time + ':00+08:00';
const review = (verdict, round = 1) => ({ round, verdict, dispatched_at: at('10:00'), at: at('10:30') });

test('right at the first review reads round 1 only, and never takes a missing or unreadable verdict for clean', () => {
  const first = (reviews) => rowMeasures({ reviews }).firstReview;
  assert.deepEqual(first([review('CLEAN')]), { value: 'clean', missing: null });
  assert.deepEqual(first([review('CLEAN with notes'), review('NOT CLEAN', 2)]), { value: 'clean', missing: null });
  for (const verdict of ['NOT CLEAN', 'NOT_CLEAN', 'not clean, 2 high', 'CHANGES REQUIRED', 'NEEDS FIX'])
    assert.equal(first([review(verdict), review('CLEAN', 2)]).value, 'not_clean', verdict);
  assert.deepEqual(first([review('CLEANUP later')]), { value: null, missing: 'unreadable' });
  assert.deepEqual(first([review('CLEAN', 2)]), { value: null, missing: 'none' }, 'a second round says nothing about the first');
  assert.deepEqual(first([review(null)]), { value: null, missing: 'none' });
  for (const reviews of [undefined, null, 'CLEAN', [], [null, 3]]) assert.deepEqual(first(reviews), { value: null, missing: 'none' });
});

test('fix rounds: a repeated round counts once, and 0 needs a clean first review', () => {
  const rounds = (row) => rowMeasures(row).fixRounds;
  assert.deepEqual(rounds({ fix_runs: [{ round: 1 }, { round: 1 }, { round: 2 }] }), { value: 2, missing: null });
  assert.deepEqual(rounds({ fix_runs: [{ dispatched_at: at('11:00') }, { dispatched_at: at('12:00') }] }), { value: 2, missing: null });
  assert.deepEqual(rounds({ fixes: [at('11:00')] }), { value: 1, missing: null }, 'the older form still counts');
  assert.deepEqual(rounds({ reviews: [review('CLEAN')] }), { value: 0, missing: null });
  assert.deepEqual(rounds({ reviews: [review('NOT CLEAN')] }), { value: null, missing: 'none' }, 'sent back, and nobody recorded the fix');
  assert.deepEqual(rounds({}), { value: null, missing: 'none' });
});

test('gate time: overlapping runs count once, one open or reversed run makes the unit unknown, none is never 0', () => {
  const gate = (gates, landed_at) => rowMeasures({ gates, landed_at }).gate;
  const run = (a, b) => ({ started_at: a && at(a), done_at: b && at(b) });
  assert.deepEqual(gate([run('12:30', '12:45')]), { value: 15, missing: null });
  assert.deepEqual(gate([run('12:30', '12:45'), run('12:40', '13:00')]), { value: 30, missing: null });
  assert.deepEqual(gate([run('12:30', '12:45'), run('12:50', null)]), { value: null, missing: 'unreadable' });
  assert.deepEqual(gate([run('12:45', '12:30')]), { value: null, missing: 'unreadable' });
  assert.deepEqual(gate([{ started_at: 'soon', done_at: at('12:30') }]), { value: null, missing: 'unreadable' });
  assert.deepEqual(gate([run('12:30', '12:45'), run('14:00', '15:00')], at('13:00')), { value: 15, missing: null }, 'a run after landing is not the way to landing');
  assert.deepEqual(gate([run('14:00', '15:00')], at('13:00')), { value: null, missing: 'none' });
  assert.deepEqual(gate(undefined), { value: null, missing: 'none' });
});

test('a lane sum keeps the counts beside each figure and gives none below the smallest sample', () => {
  const unit = (minutes, verdict = 'CLEAN') => ({ measures: rowMeasures({ author_model: 'opus', reviews: [review(verdict)],
    gates: [{ started_at: at('12:00'), done_at: at('12:' + minutes) }] }) });
  const few = sumMeasures([unit(10), unit(20), { measures: rowMeasures({}) }]);
  assert.equal(few.minKnown, MIN_KNOWN);
  assert.deepEqual(few.firstReview, { known: 2, none: 1, unreadable: 0, clean: 2, share: null });
  assert.deepEqual(few.gate, { known: 2, none: 1, unreadable: 0, total: 30, typical: null, least: 10, most: 20 });
  assert.deepEqual(few.models, { opus: 2 });
  assert.equal(few.modelMissing, 1);
  const enough = sumMeasures([unit(10), unit(20), unit(30), unit(40), unit(50, 'NOT CLEAN')]);
  assert.equal(enough.firstReview.share, 0.8);
  assert.equal(enough.gate.typical, 30);
  assert.deepEqual(enough.fixRounds, { known: 4, none: 1, unreadable: 0, total: 0, typical: null, least: 0, most: 0 });
  const nothing = sumMeasures([]);
  assert.deepEqual(nothing.gate, { known: 0, none: 0, unreadable: 0, total: null, typical: null, least: null, most: null }, 'no observation is not 0');
  assert.deepEqual(nothing.firstReview, { known: 0, none: 0, unreadable: 0, clean: null, share: null });
});

test('the kind of work is the recorded one, and anything else is unknown, never a guess (LEARNING-21)', () => {
  for (const kind of ['author', 'doc', 'spike', 'diagnose']) assert.equal(rowMeasures({ work_kind: kind }).kind, kind);
  for (const row of [{}, { work_kind: null }, { work_kind: 'chore' }, { work_kind: 7 }, { work_kind: ['author'] },
    { kind: 'author', title: 'fix the docs', fix_runs: [{ round: 1 }] }]) assert.equal(rowMeasures(row).kind, null, JSON.stringify(row));
  const rows = ['author', 'author', 'doc', 'chore', undefined].map((work_kind) => ({ measures: rowMeasures({ work_kind }) }));
  assert.deepEqual(countKinds(rows), { kinds: { author: 2, doc: 1 }, kindMissing: 2 });
  assert.deepEqual(countKinds([]), { kinds: {}, kindMissing: 0 });
});

test('the model of the author is passed on only as a short plain name', () => {
  assert.equal(rowMeasures({ author_model: 'claude-opus-5' }).model, 'claude-opus-5');
  for (const author_model of ['/Users/x/y', 'a'.repeat(80), 7, '', null, '<b>']) assert.equal(rowMeasures({ author_model }).model, null);
});
