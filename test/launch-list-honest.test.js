/**
 * test/launch-list-honest.test.js: the list of work offers what the preview accepts, gives the preview's own reason for the
 * rest, and leaves out the units of other projects (COMP-V2-ACCEPTANCE-FIXES-1, B-LL).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchWorld } from './helpers/launch-world.js';

const LIST = '/api/launch/list';
const byId = (answer) => Object.fromEntries(answer.body.entries.map((entry) => [entry.id, entry]));

/** One item in every state a unit can be filed for, each unit on a lane that is free. */
async function mixedDesk(t) {
  const w = await launchWorld(t);
  w.feature('RD-2', { status: 'COMPLETE' });
  w.feature('RD-3', { status: 'PARTIAL' });
  w.feature('RD-4', { status: 'PARKED' });
  w.feature('RD-5', { commitment: undefined });
  w.feature('RD-6', { links: [{ kind: 'depends_on', to_code: 'RD-1' }] });
  for (const n of [2, 3, 4, 5, 6]) w.unit(`RD${n}-A`, `RD-${n}`);
  w.unit('RD77-LOST', 'RD-77');
  w.unit('OT9-A', 'OT-9');
  w.unit('OT8-A', 'other-desk:OT-8');
  return w;
}

test('every unit in the list says what its preview says', async (t) => {
  const w = await mixedDesk(t);
  const list = byId(await w.get(LIST));
  assert.deepEqual(Object.keys(list).sort(), ['RD1-A', 'RD2-A', 'RD3-A', 'RD4-A', 'RD5-A', 'RD6-A', 'RD77-LOST']);
  for (const [id, entry] of Object.entries(list)) {
    const preview = await w.preview(id);
    assert.equal(entry.launchable, preview.status === 200, id);
    assert.equal(entry.why ?? null, preview.status === 200 ? null : preview.body.error, id);
  }
  assert.equal(list['RD1-A'].launchable, true);
  assert.equal(list['RD2-A'].why, 'Status · COMPLETE');
  assert.match(list['RD6-A'].why, /^Waits for .*RD-1 \(not finished yet\)$/);
  assert.match(list['RD77-LOST'].why, /no single item RD-77/);
});

test('a unit of another project is in neither list, and its preview by hand is refused', async (t) => {
  const w = await mixedDesk(t);
  for (const path of [LIST, '/api/roadmap/execution']) {
    const list = byId(await w.get(path));
    assert.ok(list['RD1-A']?.launchable, path);
    assert.equal(list['OT9-A'], undefined, path);
    assert.equal(list['OT8-A'], undefined, path);
    assert.equal(list['RD4-A'].launchable, false, path);
  }
  const preview = await w.preview('OT9-A');
  assert.equal(preview.status, 409);
  assert.match(preview.body.error, /project/);
});

test('a busy lane and full slots hold the units in the list of work, the page of an item counts them itself', async (t) => {
  const w = await launchWorld(t);
  w.fleet([{ session: 'print', label: 'other-job' }]);
  const entry = byId(await w.get(LIST))['RD1-A'];
  assert.equal(entry.launchable, false);
  assert.match(entry.why, /Lane print is busy with job other-job/);
  assert.equal(entry.why, (await w.preview()).body.error);
  assert.equal(byId(await w.get('/api/roadmap/execution'))['RD1-A'].launchable, true);
});

test('without a readable roadmap no unit is left out and none is offered', async (t) => {
  const w = await mixedDesk(t);
  w.write('.compose/roadmap-portfolio.json', '{ not json');
  const warn = t.mock.method(console, 'warn', () => {});
  const list = byId(await w.get(LIST));
  assert.ok(list['OT9-A']);
  assert.deepEqual(Object.values(list).filter((entry) => entry.launchable || !entry.why), []);
  assert.ok(warn.mock.calls.some((call) => /WARNING: the roadmap cannot be read/.test(call.arguments[0])));
});
