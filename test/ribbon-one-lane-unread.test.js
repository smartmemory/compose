/** COMP-ROOM-DAY 022: one lane file that cannot be read is named alone; the other lanes stay on the phone, where their drawer opens. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachRibbonRoutes } from '../server/ribbon-routes.js';
import { phoneLines } from '../src/components/ribbon/now/nowLists.js';
import { sourceErrorLines } from '../src/components/ribbon/ribbonLayout.js';

const NOW = Date.parse('2026-10-31T12:00:00Z');
const T = (s) => `2026-10-31T${s}:00.000Z`;
const events = { owner_waits: [], reviews: [], fix_runs: [], gates: [], deploys: [], fixes: [], ready_at: T('10:00'), dispatched_at: T('11:00'), author_done_at: null, landed_at: null, account: null };
const PRINT = { id: 'U1', lane: 'print', title: 'Print the report', titleSource: 'stamp', state: 'authoring', landedAt: null, deployedAt: null, events };
const MISSING = { error: 'side: stamp file not found' };

async function ribbon(units, coverage) {
  const dir = mkdtempSync(join(tmpdir(), 'ribbon-one-lane-'));
  const app = express();
  attachRibbonRoutes(app, { deps: {
    now: () => NOW, warn: () => {}, dataDir: () => dir,
    loadUnits: async () => ({ units, coverage, asOf: new Date(NOW).toISOString() }),
    loadSnapshots: async () => [], loadGateLog: async () => [], loadLaunchEvents: async () => [], loadSeats: async () => ({ seats: [] }), loadOwnerQueue: async () => [],
    ledger: { get: async () => ({ value: [] }), rows: () => [] }, loadOutage: async () => ({ state: 'ok', since: null }),
    eta: async () => ({ p50: '2h', p80: '3h', asOf: 'a', raw: 'r' }),
  } });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/ribbon?from=2026-10-31T00:00:00Z&to=2026-10-31T23:00:00Z`);
    assert.equal(res.status, 200);
    return await res.json();
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
}

describe('one unreadable lane file', () => {
  it('the readable lane is listed and the missing one is named', async () => {
    const body = await ribbon([PRINT], { print: {}, side: MISSING });
    assert.equal(body.sourceErrors.stamps, undefined);
    assert.equal(body.sourceErrors['stamps.side'], 'side: stamp file not found');
    assert.deepEqual(phoneLines(body, null, NOW).map((l) => [l.lane, l.title]), [['print', 'Print the report']]);
    assert.deepEqual(sourceErrorLines(body.sourceErrors).map((l) => l.text), ['What the side lane is doing: not found, so not shown']);
  });

  it('no lane readable: every lane is unknown, not empty', async () => {
    const body = await ribbon([], { side: MISSING });
    assert.equal(body.sourceErrors.stamps, 'side: stamp file not found');
    assert.equal(phoneLines(body, null, NOW), null);
  });

  it('a lane name with a dot keeps its name', () => {
    assert.deepEqual(sourceErrorLines({ 'stamps.2.0': 'x', 'quota.seat3': 'y' }).map((l) => l.key), ['stamps.2.0', 'quota']);
  });
});
