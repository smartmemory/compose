/** A missing estimate says why: no profile, too few records, unreadable, or the estimator's own line. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachRibbonRoutes } from '../server/ribbon-routes.js';
import { expectedLanding } from '../src/components/ribbon/lane/laneLogic.js';
import { phoneLines } from '../src/components/ribbon/now/nowLists.js';

const NOW = Date.parse('2026-10-31T12:00:00Z');
const T = (s) => `2026-10-31T${s}:00.000Z`;
const events = { owner_waits: [], reviews: [], fix_runs: [], gates: [], deploys: [], fixes: [], ready_at: T('10:00'), dispatched_at: T('11:00'), author_done_at: null, landed_at: null, account: null };
const UNIT = { id: 'U1', lane: 'print', title: 'Print the report', titleSource: 'stamp', state: 'authoring', landedAt: null, deployedAt: null, events };

/** The ribbon's own answer for one lane whose estimator returns or throws what `eta` does. */
async function ribbon(eta) {
  const dir = mkdtempSync(join(tmpdir(), 'ribbon-estimate-'));
  const app = express();
  attachRibbonRoutes(app, { deps: {
    now: () => NOW, warn: () => {}, dataDir: () => dir,
    loadUnits: async () => ({ units: [UNIT], coverage: { print: {} }, asOf: new Date(NOW).toISOString() }),
    loadSnapshots: async () => [], loadGateLog: async () => [], loadLaunchEvents: async () => [], loadSeats: async () => ({ seats: [] }), loadOwnerQueue: async () => [],
    ledger: { get: async () => ({ value: [] }), rows: () => [] }, loadOutage: async () => ({ state: 'ok', since: null }),
    eta,
  } });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/ribbon?from=2026-10-31T00:00:00Z&to=2026-10-31T23:00:00Z`);
    assert.equal(res.status, 200);
    return await res.json();
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
}

const words = (body) => ({ panel: expectedLanding(body.lanes.find((l) => l.lane === 'print'), body.now ?? NOW), phone: phoneLines(body, null, NOW)[0].eta });

describe('why a lane has no estimate', () => {
  const rows = [
    ['no profile', { noData: true, raw: 'no estimate profile for print' }, 'no estimate (no profile)', 'none (no profile)'],
    ['too few records', { noData: true, raw: 'NO DATA (n=3)' }, 'no estimate (n<10)', 'none (n<10)'],
    ['another line of the source', { noData: true, raw: 'NO DATA: no finished step of this kind' }, 'no estimate', 'no data'],
    ['ten records is not too few', { noData: true, raw: 'NO DATA (n=10)' }, 'no estimate', 'no data'],
  ];
  for (const [name, eta, panel, phone] of rows) {
    it(name, async () => {
      const got = words(await ribbon(async () => eta));
      assert.deepEqual(got, { panel: { text: panel, sub: eta.raw }, phone });
    });
  }

  for (const [name, eta] of [['the reader answers with an error', async () => ({ error: 'estimator exited 2' })], ['the reader throws', async () => { throw new Error('estimator exited 2'); }]]) {
    it(`unreadable: ${name}`, async () => {
      const body = await ribbon(eta);
      assert.match(body.sourceErrors.eta, /estimator exited 2/);
      const got = words(body);
      assert.equal(got.panel.text, 'no estimate (unreadable)');
      assert.match(got.panel.sub, /estimator exited 2/);
      assert.equal(got.phone, 'none (unreadable)');
    });
  }
});
