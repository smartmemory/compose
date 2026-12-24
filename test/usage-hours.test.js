/**
 * Spend by hour (COMP-ROOM-PROJECT B-UH): every hour of today has a start, an end and a state, the answer names its time
 * zone, and an hour leads to the calls behind its number. A missing hour is never $0.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import Ajv from 'ajv';
import { attachUsageRoutes, dayHours, localIso } from '../server/usage-routes.js';

const at = (h, m = 0) => new Date(2026, 11, 24, h, m).getTime();
const start = (h) => localIso(new Date(at(h)));
const bucket = (h, usd, extra = {}) => ({ start: start(h), usd, calls: 3, by_engine: { opus: usd }, by_session: { 'lead-x': usd / 4, 's-main': (usd * 3) / 4 }, ...extra });

test('each hour of today carries start, end and state; a missing one is not recorded, the open one has no number', () => {
  const rows = dayHours({ buckets: [bucket(0, 2), bucket(2, 0, { calls: 0, by_engine: {}, by_session: {} })] }, at(3, 40));
  assert.deepEqual(rows.map((r) => [r.start, r.end, r.state, r.usd, r.calls]), [
    [start(0), start(1), 'complete', 2, 3],
    [start(1), start(2), 'not_recorded', null, null],
    [start(2), start(3), 'complete', 0, 0],
    [start(3), start(4), 'running', null, null],
  ]);
});

test('an hour that ended minutes ago is still being counted', () => {
  assert.equal(dayHours({ buckets: [bucket(2, 5)] }, at(3, 5)).find((r) => r.start === start(2)).state, 'running');
  assert.equal(dayHours({ buckets: [bucket(2, 5)] }, at(3, 11)).find((r) => r.start === start(2)).state, 'complete');
});

test('the first hour of the day is there, running', () => {
  assert.deepEqual(dayHours({ buckets: [] }, at(0, 20)).map((r) => r.state), ['running']);
});

async function serve(readHourly, run) {
  const app = express();
  attachUsageRoutes(app, { readHourly, readCredit: async () => ({}), readSeats: async () => ({ seats: [] }), now: () => at(3, 40) });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const get = async (path) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`); return { status: r.status, body: await r.json() }; };
  try { await run(get); } finally { server.close(); }
}

test('the route names its time zone and an hour leads to its calls by session and model, the largest first', async () => {
  const doc = { time_zone: 'Asia/Singapore', buckets: dayHours({ buckets: [bucket(0, 2)] }, at(3, 40)) };
  await serve(async () => doc, async (get) => {
    const list = await get('/api/usage/hourly');
    const schema = JSON.parse(readFileSync(new URL('../contracts/usage-hourly.schema.json', import.meta.url), 'utf8'));
    const ajv = new Ajv({ strict: false });
    assert.ok(ajv.validate(schema, list.body), JSON.stringify(ajv.errors));
    assert.equal(list.body.hourly.value.time_zone, 'Asia/Singapore');
    assert.equal(list.body.hourly.value.buckets[0].sessions, undefined, 'the list stays small');

    const calls = await get(`/api/usage/hourly/calls?start=${encodeURIComponent(start(0))}`);
    assert.equal(calls.status, 200);
    assert.deepEqual(calls.body.hour, { start: start(0), end: start(1), state: 'complete', usd: 2, calls: 3, sessions: [{ name: 's-main', usd: 1.5 }, { name: 'lead-x', usd: 0.5 }], models: [{ name: 'opus', usd: 2 }] });
    const missing = await get(`/api/usage/hourly/calls?start=${encodeURIComponent(start(1))}`);
    assert.deepEqual([missing.body.hour.calls, missing.body.hour.sessions], [null, null]);
    assert.equal((await get('/api/usage/hourly/calls?start=2020-01-01T00:00:00Z')).status, 404);
    assert.equal((await get('/api/usage/hourly/calls')).status, 400);
    assert.equal((await get('/api/usage/hourly/calls?start=a&start=b')).status, 400);
  });
});

test('when the spend could not be read, neither route makes up a number', async () => {
  const warn = console.warn; console.warn = () => {};
  try {
    await serve(async () => { throw new Error('reader down'); }, async (get) => {
      assert.deepEqual((await get('/api/usage/hourly')).body.hourly.value, null);
      assert.equal((await get(`/api/usage/hourly/calls?start=${encodeURIComponent(start(0))}`)).status, 503);
    });
  } finally { console.warn = warn; }
});
