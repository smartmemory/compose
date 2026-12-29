/** Fleet progress spans arbitrary HTTP chunks. Only a complete final frame is a successful read. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundedFleetResponse, readFleetResponse } from '../src/lib/fleetStream.js';
import { firstFleetRead, firstStatusRead, mergeFleetReading, retainAnswers } from '../src/lib/fleetReading.js';
import { sessionsSource } from '../src/components/ribbon/lane/laneLogic.js';

const headers = { 'content-type': 'application/x-ndjson; charset=utf-8' };
const early = { pending: true, sources: { sm_status: { pending: true }, stratum: { value: { jobs: [{ label: 'résumé' }] } } } };
const done = { sources: { sm_status: { value: { jobs: { value: [] } } }, stratum: early.sources.stratum } };
const frame = value => JSON.stringify(value) + '\n';

test('preserves a split UTF-8 label and reads the final snapshot from the same chunk', async () => {
  const bytes = new TextEncoder().encode(frame(early) + frame(done));
  const split = bytes.indexOf(0xc3) + 1;
  assert.ok(split > 0);
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, split));
      controller.enqueue(bytes.slice(split));
      controller.close();
    },
  });
  const seen = [];
  const result = await readFleetResponse(new Response(stream, { headers }), value => seen.push(value));
  assert.deepEqual(seen, [early]);
  assert.deepEqual(result, done);
});

test('a truncated stream cannot turn an interim count into the final reading', async () => {
  const response = new Response(frame(early) + '{"sources":', { headers });
  await assert.rejects(readFleetResponse(response, () => {}), /ended before/);
});

test('a pending status never replaces a newer revision, even as the queue changes', () => {
  const snapshot = (number, jobs) => ({
    sources: { sm_status: { revision: { run: 'run', number }, cursor: number, value: {
      jobs: { value: jobs }, queue: { value: [{ id: 'old' }] },
    } } },
  });
  const last = snapshot(9, [1, 2]);
  const pending = { pending: true, sources: { sm_status: { pending: true, value: { queue: { value: [] } } } } };
  const kept = mergeFleetReading(last, pending);
  assert.deepEqual(kept.refreshing, ['sm_status']);
  assert.equal(kept.sources.sm_status.revision.number, 9);
  assert.deepEqual(kept.sources.sm_status.value.queue.value, []);
  assert.equal(last.sources.sm_status.value.queue.value.length, 1);
  assert.equal(firstFleetRead(kept), false);
  assert.equal(firstStatusRead(kept), false);
  const late = snapshot(2, [3]);
  delete late.sources.sm_status.value.queue;
  const result = mergeFleetReading(kept, late);
  assert.deepEqual(result.sources.sm_status.value.jobs.value, [1, 2]);
  assert.deepEqual(result.sources.sm_status.value.queue.value, []);
  assert.equal(result.refreshing, undefined);
  assert.equal(mergeFleetReading(result, snapshot(10, [3])).sources.sm_status.revision.number, 10);
});

test('a new user sees pending alerts, lane and costs until their sources answer', () => {
  assert.equal(firstFleetRead(early), true);
  assert.equal(firstStatusRead(early), true);
  assert.equal(sessionsSource({ data: early, loading: true }, 'test').status, 'loading');
  assert.equal(sessionsSource({ data: done, loading: false }, 'test').status, 'unavailable');
  const cadence = { sources: { ...done.sources, cadence: { pending: true } } };
  assert.equal(firstStatusRead(cadence), false);
  assert.equal(firstFleetRead(cadence), true);
  assert.equal(firstFleetRead(done), false);
});

test('progress cannot keep a poll alive past its overall deadline', async () => {
  const ctrl = new AbortController();
  const chunk = new TextEncoder().encode(frame(early));
  let ticks = 0;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(chunk);
      const pulse = setInterval(() => controller.enqueue(chunk), 10);
      ctrl.signal.addEventListener('abort', () => { clearInterval(pulse); controller.close(); }, { once: true });
    },
  });
  try {
    const response = new Response(stream, { headers });
    await assert.rejects(boundedFleetResponse(response, ctrl, () => { ticks++; }, 1000, 80), /did not finish/);
    assert.ok(ticks > 0);
    assert.equal(ctrl.signal.aborted, true);
  } finally { ctrl.abort(); }
});

test('each complete progress frame restarts the silence deadline until the final reading', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let writer;
  const stream = new ReadableStream({ start(c) { writer = c; } });
  const ctrl = new AbortController();
  const seen = [];
  const read = boundedFleetResponse(new Response(stream, { headers }), ctrl, v => seen.push(v), 10_000, 160_000);
  try {
    for (const part of [early, early, done]) {
      t.mock.timers.tick(8000);
      writer.enqueue(new TextEncoder().encode(frame(part)));
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(ctrl.signal.aborted, false);
    }
    assert.deepEqual(await read, done);
    assert.deepEqual(seen, [early, early]);
  } finally {
    writer.close();
    await read.catch(() => {});
  }
});

test('a pending source never revives an earlier reader error', () => {
  const before = { sources: { sm_status: { error: 'reading failed', value: { jobs: { value: [] } } } } };
  const reading = mergeFleetReading(before, early);
  assert.equal(reading.sources.sm_status.pending, true);
  assert.equal(firstStatusRead(reading), true);
  assert.equal(reading.refreshing, undefined);
});

test('retained queue and alerts do not advance status or import a partial first reading', () => {
  const previous = { fetchedAt: 44, data: { ...done, generated: 'old', notify: { entries: {} } } };
  const queue = { value: [] };
  const entries = { 'ask:one': { action: 'answered' } };
  const part = { ...early, generated: 'later', notify: { entries }, sources: {
    sm_status: { pending: true, value: { queue, jobs: { value: [1, 2] } } },
  } };
  const next = retainAnswers(previous, part);
  assert.equal(next.fetchedAt, 44);
  assert.equal(next.data.generated, 'old');
  assert.equal(next.data.notify.generated, 'later');
  assert.equal(next.data.notify.entries, entries);
  assert.equal(next.data.sources.sm_status.value.queue, queue);
  assert.equal(next.data.sources.sm_status.value.jobs, done.sources.sm_status.value.jobs);
  assert.equal(next.data.sources.stratum, done.sources.stratum);
  assert.equal(previous.data.sources.sm_status.value.queue, undefined);
  assert.deepEqual(retainAnswers({ data: null }, part), { data: null });
  queue.error = 'unknown';
  part.notify.error = 'unavailable';
  assert.deepEqual(retainAnswers(previous, part), previous);
});
