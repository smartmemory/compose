/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (B-OBS, B-UI): every reading of a source says which one it is, what time it is whole for and
 * from where to go on, in one shape (contracts/source-observation.schema.json), so that two answers can be compared.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import express from 'express';
import { createSourceCache } from '../server/fleet-routes.js';
import { attachUnitIndexRoutes } from '../server/unit-index-routes.js';
import { attachProcessRoutes, resolveProcessSources } from '../server/process-routes.js';

const schema = JSON.parse(readFileSync(new URL('../contracts/source-observation.schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv({ strict: false });
addFormats(ajv);
const valid = ajv.compile(schema);
const quiet = { warn: () => {}, info: () => {} };
const NOW = 1_800_000_000_000;

async function withRoutes(fn) {
  const root = mkdtempSync(join(tmpdir(), 'source-observation-'));
  const clock = { t: NOW };
  mkdirSync(join(root, 'queues'));
  mkdirSync(join(root, 'out'));
  const stamp = (units) => writeFileSync(join(root, 'queues', 'x-units.json'), JSON.stringify({ units }));
  stamp({ U1: { title: 'one', ready_at: '2026-10-31T01:00:00Z' }, U2: { title: 'two', ready_at: '2026-10-30T01:00:00Z' } });
  writeFileSync(join(root, 'kpi.jsonl'), ['2026-10-02', '2026-10-01'].map((date) => JSON.stringify({ date, lane: 'x' })).join('\n'));
  const env = { HOME: root, COMPOSE_OPS_STATUS_DIR: join(root, 'out'), COMPOSE_PROCESS_QUEUES_DIR: join(root, 'queues'), COMPOSE_PROCESS_EXTRA: '', COMPOSE_PROCESS_KPI_HISTORY: join(root, 'kpi.jsonl') };
  const opts = { env, sources: resolveProcessSources(env), now: () => clock.t, ...quiet };
  const app = express();
  attachUnitIndexRoutes(app, { ...opts, getRoot: () => root });
  attachProcessRoutes(app, { ...opts, projectRoot: () => root });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const get = async (path, after) => (await fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers: after ? { 'X-Compose-Visit-After': String(after) } : {} })).json();
  try { await fn({ get, clock, stamp }); } finally { await new Promise((r) => server.close(r)); rmSync(root, { recursive: true, force: true }); }
}

describe('a reading of a source', () => {
  it('is numbered; a failed read is a newer one and says so; the time it covers ends when the reading began', async () => {
    const clock = { t: NOW };
    let fail = false;
    const cache = createSourceCache('t', async () => { clock.t += 50; if (fail) throw new Error('gone'); return 'v'; }, { ttlMs: 10, now: () => clock.t, ...quiet });
    const one = await cache.get();
    const again = await cache.get();
    clock.t += 100; fail = true;
    const two = await cache.get({ waitForRefresh: true });
    for (const r of [one, again, two]) assert.equal(valid(r), true, JSON.stringify(valid.errors));
    assert.deepEqual([one, again, two].map((r) => r.revision.number), [1, 1, 2]);
    assert.equal(two.revision.run, one.revision.run);
    assert.equal(two.error, 'gone');
    assert.deepEqual(one.covers, { from: 'not recorded', to: new Date(NOW).toISOString() });
    assert.equal(one.ts, NOW + 50);
  });

  it('the units index can be compared: the same reading has the same number, its cursor leads past it', () => withRoutes(async ({ get, clock, stamp }) => {
    const one = await get('/api/units/index');
    assert.equal(valid(one.reading), true, JSON.stringify(valid.errors));
    assert.deepEqual([one.reading.stale, one.reading.refreshing, one.reading.error], [false, false, null]);
    assert.equal(one.reading.covers.from, '2026-10-30T01:00:00Z');
    stamp({ U3: { title: 'three' } });
    clock.t += 1000; // inside the window of the source
    assert.deepEqual((await get('/api/units/index')).reading.revision, one.reading.revision);
    const next = await get('/api/units/index', one.reading.cursor);
    assert.equal(next.reading.revision.number, one.reading.revision.number + 1);
    assert.deepEqual(next.units.map((u) => u.id), ['U3']);
  }));

  it('every source of the process answer says it, and its cursor leads past it too', () => withRoutes(async ({ get, clock }) => {
    const one = await get('/api/process');
    for (const [name, r] of Object.entries(one.sources)) assert.equal(valid(r), true, `${name}: ${JSON.stringify(valid.errors)}`);
    assert.equal(one.sources.history.covers.from, '2026-10-01');
    clock.t += 1000;
    const next = await get('/api/process', one.sources.stamps.cursor);
    assert.equal(next.sources.stamps.revision.number, one.sources.stamps.revision.number + 1);
  }));
});
