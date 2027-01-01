import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildUnitRecord } from '../lib/unit-record.js';
import { inspectIndex } from '../src/overview/monitor/profile.js';
import { readHold, taskContext } from '../src/overview/monitor/recordContext.js';

const asOf = '2026-12-12T05:00:00Z';
const unit = { id: 'TEST-HOLD', state: 'held', lane: 'billing', dispatchedAt: asOf };
const index = units => inspectIndex({ asOf, projectLanes: ['billing', 'report'], units });
const [row] = index([unit]).records;
const note = 'Waiting on the report owner.';
const record = buildUnitRecord({ id: unit.id, lane: unit.lane, now: Date.parse(asOf),
  row: { state: 'held', held_reason: note, held_at: asOf }, sources: { stamps: 'ok' } });
const piece = { unit: unit.id, id: 'export', state: 'held', recorded: { number: 2 } };
const task = { id: 'wave', pieces: [piece] };
const ask = { id: 'choose', src: 'owner-queue', unit: unit.id, effort: task.id, step: piece.id };
const data = { asks: [ask], efforts: [task] };

test('the observed hold reason comes from the exact queue record and keeps its date and coverage', () => {
  assert.deepEqual(readHold(row, record), { note, partial: false, at: Date.parse(asOf), source: 'stamp held_reason' });
  assert.equal(readHold(row, { ...record, sources: { stamps: 'partial' } }).partial, true);
  const noNote = buildUnitRecord({ id: unit.id, lane: unit.lane, row: { state: 'held' }, sources: { stamps: 'ok' } });
  assert.equal(readHold(row, noNote).note, undefined);
});

test('a different ID, state or lane and a disputed filing cannot explain the selected hold', () => {
  for (const change of [{ id: 'TEST-OTHER' }, { step: 'landed' }, { lane: 'other' },
    { filed: ['billing', 'report'] }, { stampRow: false }, { why: { ...record.why, step: 'blocked' } }]) {
    assert.equal(readHold(row, { ...record, ...change }), null);
  }
});

test('one exact active step can open its question even with an older completed attempt', () => {
  const prior = { ...piece, state: 'done' };
  const context = taskContext(row, { ...data, efforts: [{ id: 'past', pieces: [prior] }, task] });
  assert.equal(context.step, piece);
  assert.deepEqual(context.linked, [ask]);
  assert.equal(context.uncertain, false);
});

test('no direct question when the attempt is gone, the link is ambiguous or the source is incomplete', () => {
  for (const change of [{ workElsewhere: true }, { effortsUnread: true }, { asksUnread: true }, { asks: [{ ...ask, matchCount: 2 }] },
    { asks: [{ ...ask, unit: 'TEST-OTHER' }] }, { asks: [{ ...ask, step: 'other' }] },
    { efforts: [task, { id: 'more', pieces: [piece] }] },
    { efforts: [{ ...task, pieces: [{ ...piece, gone: true }] }] },
    { efforts: [{ ...task, pieces: [{ ...piece, lane: 'other' }] }] }]) {
    assert.deepEqual(taskContext(row, { ...data, ...change }).linked, []);
  }
});

test('an ID shared across lanes remains two records but cannot identify a task by itself', () => {
  for (const other of [unit, { ...unit, lane: 'report', dispatchedAt: '2026-01-01T05:00:00Z' }]) {
    const reading = index([unit, other]);
    assert.equal(reading.records.length, 2);
    for (const r of reading.records) {
      assert.deepEqual(taskContext(r, data).tasks, []);
      assert.deepEqual(taskContext(r, data).linked, []);
      assert.equal(readHold(r, record), null);
    }
  }
});
