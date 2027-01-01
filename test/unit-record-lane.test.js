// 019: a unit id filed in two lanes shows the chosen lane's blocker, never the other lane's. Real files, real reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadUnitRecord, readStampRows } from '../server/unit-record-routes.js';

const held = { id: 'U-1', state: 'review', dispatched_at: '2026-12-30T09:00:00Z', owner_waits: [{ start: '2026-12-31T11:00:00Z' }] };
const blocked = { id: 'U-1', state: 'blocked', blocked_on: 'a signed export' };

async function read(lanes, chosen, { folder = 'dir', id = 'U-1' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'unit-lane-'));
  try {
    const queuesDir = join(dir, 'queues'), unitsDir = join(dir, 'units');
    mkdirSync(unitsDir);
    if (folder === 'dir') mkdirSync(queuesDir);
    if (folder === 'file') writeFileSync(queuesDir, 'not a folder');
    for (const [lane, rows] of Object.entries(lanes)) writeFileSync(join(queuesDir, lane + '-units.json'), typeof rows === 'string' ? rows : JSON.stringify({ units: rows }));
    mkdirSync(join(unitsDir, id));
    const landFile = join(dir, 'land.tsv');
    writeFileSync(landFile, 'when\tunit\trepo\toutcome\n2026-12-31T12:00:00\tU-1\tcore\trefused:own-tests-failed\n');
    return await loadUnitRecord(id, {
      unitsDir, claimsDir: join(dir, 'claims'), landFile, ledger: async () => [], now: Date.now, programs: () => [], lane: chosen,
      stamps: async () => ({ value: await readStampRows({ queuesDir }) }),
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const what = (r) => r.waitsOn.map((w) => w.what);
const both = { alpha: [held], beta: [blocked] };

test('each lane shows its own blocker and not the other lane\'s', async () => {
  const alpha = await read(both, 'alpha');
  assert.deepEqual(what(alpha), ['the owner']);
  assert.equal(alpha.why.text, 'waits on the owner');
  assert.equal(alpha.waitsLane, 'alpha');
  const beta = await read(both, 'beta');
  assert.deepEqual(what(beta), ['a signed export']);
  assert.doesNotMatch(beta.why.text, /owner/);
});

test('with no lane to tell, the record says so and shows no lane\'s blocker', async () => {
  for (const chosen of [null, 'gamma']) {
    const r = await read(both, chosen);
    assert.deepEqual(r.waitsOn, []);
    assert.match(r.waitsUnknown, /^not known, this work is filed 2 times \(alpha, beta\)/);
    assert.doesNotMatch(r.why.text, /owner|signed export|refused/);
  }
});

test('a once-filed id does not lend its blocker to another chosen lane', async () => {
  const r = await read({ alpha: [held] }, 'beta');
  assert.deepEqual(r.waitsOn, []);
  assert.match(r.waitsUnknown, /in lane alpha, not in lane beta/);
});

// The words a person reads about the stamps: a repeated id is not a failed read, a broken lane file is named.
const fine = { id: 'U-2', state: 'review', dispatched_at: '2026-12-30T09:00:00Z' };

test('work filed in two lanes does not make the stamps a failed read', async () => {
  const r = await read(both, 'alpha');
  assert.equal(r.sources.stamps, 'ok');
  assert.equal(r.stampLanes, undefined);
});

test('work filed twice in one lane says so, and the stamps were read', async () => {
  const r = await read({ alpha: [held, blocked] }, 'alpha');
  assert.equal(r.sources.stamps, 'ok');
  assert.equal(r.why.text, 'reason not shown, because this work is filed 2 times in alpha');
  assert.equal(r.waitsUnknown, 'not known, this work is filed 2 times in alpha');
});

test('another unit filed twice leaves this one alone', async () => {
  const r = await read({ alpha: [held, fine], beta: [blocked] }, 'alpha', { id: 'U-2' });
  assert.equal(r.sources.stamps, 'ok');
});

test('one broken lane file is named, also beside work filed twice', async () => {
  for (const lanes of [{ alpha: [held], gamma: '{' }, { ...both, gamma: '{' }]) {
    const r = await read(lanes, 'alpha');
    assert.equal(r.sources.stamps, 'partial (gamma: not JSON)');
    assert.deepEqual(r.stampLanes, ['gamma']);
  }
});

test('when no lane file could be read the stamps were not read', async () => {
  const r = await read({ alpha: '{', beta: '{' }, null);
  assert.match(r?.sources.stamps ?? '', /^unreadable \(alpha: not JSON; beta: not JSON\)/);
  assert.deepEqual(r.stampLanes, ['alpha', 'beta']);
});

test('a lane folder that cannot be opened, or is missing, says which', async () => {
  assert.match((await read({}, null, { folder: 'file' })).sources.stamps, /^unreadable \(ENOTDIR\)/);
  assert.equal((await read({}, null, { folder: 'none' })).sources.stamps, 'not found');
});

test('work nobody has started says it is not started yet', async () => {
  for (const state of ['queued', 'ready', 'filed', 'planned', 'queue', undefined]) {
    const r = await read({ alpha: [{ id: 'U-2', state, filed_at: '2026-12-30T09:00:00Z' }] }, null, { id: 'U-2' });
    assert.equal(r.why.text, 'not started yet', String(state));
  }
});

test('work with any sign of a start does not say it is not started', async () => {
  for (const row of [{ state: 'queued', dispatched_at: '2026-12-30T09:00:00Z' }, { state: 'review' }, { state: 'blocked' }]) {
    const r = await read({ alpha: [{ id: 'U-2', ...row }] }, null, { id: 'U-2' });
    assert.notEqual(r.why.text, 'not started yet', JSON.stringify(row));
  }
});
