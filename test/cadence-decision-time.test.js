// COMP-V2-ACCEPTANCE-FIXES-1 (A06 F2): the page shows when Cadence decided, not when Compose read it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCadence } from '../server/fleet-routes.js';

const belt = (_req, res) => { res.writeHead(200); res.end(JSON.stringify({ generatedAt: '2026-12-24T03:45:00.000Z', readiness: { launchable: 1 }, units: [], errors: [] })); };

test('the reading carries the time inside the snapshot; no snapshot, or none with a time, is unknown and never the time of the read', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cadence-decided-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cadenceSnapshot = join(dir, 'snapshot.json');
  const read = () => readCadence(belt, { shadowPath: join(dir, 'none.jsonl'), cadenceSnapshot });
  assert.equal((await read()).decidedAt, null, 'no snapshot');
  writeFileSync(cadenceSnapshot, '{"v":1}');
  assert.equal((await read()).decidedAt, null, 'a snapshot without a time');
  writeFileSync(cadenceSnapshot, JSON.stringify({ v: 1, ts: Date.parse('2026-12-24T03:32:33Z') / 1000 }));
  const value = await read();
  assert.equal(value.decidedAt, '2026-12-24T03:32:33.000Z');
  assert.equal(value.generatedAt, '2026-12-24T03:45:00.000Z');
});
