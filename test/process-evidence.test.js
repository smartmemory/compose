import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { attachProcessRoutes } from '../server/process-routes.js';

const start = '2026-12-19T11:00:00Z';
const end = '2026-12-19T11:30:00Z';
const ready = { ready_at: start, dispatched_at: start, author_done_at: end, landed_at: end };
async function serve(t, remote = false) {
  const root = mkdtempSync(join(tmpdir(), 'test_process_evidence_'));
  const app = express();
  const dir = join(root, 'queues');
  mkdirSync(dir);
  const file = join(dir, 'one-units.json');
  const extra = join(root, 'more.json');
  writeFileSync(extra, JSON.stringify({ units: { SAME: { ...ready, reviews:[{ at: start, dispatched_at:end }] } } }));
  let now = 100;
  attachProcessRoutes(app, {
    remote, now: () => now, projectRoot: () => root, ttlMs: { stamps: 100 },
    sources: { queuesDir: dir, extra: [['one', extra]], statusDir: root, historyFile: join(root,'history') },
    warn: () => {}, info: () => {},
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); rmSync(root, { recursive: true, force:true }); });
  await once(server, 'listening');
  const get = (q) => fetch('http://127.0.0.1:' + server.address().port + '/api/process' +
    (q ? '/evidence?' + new URLSearchParams(q) : ''));
  return { root, get, advance: () => { now += 101; }, save: units => writeFileSync(file, JSON.stringify({units})) };
}

test('the lane bar, causes and per-observation minutes share one pinned reading across sources', async t => {
  const {root, get, save, advance} = await serve(t);
  save({
    SAME: { ...ready, private: 'never publish' },
    REVIEW: { ...ready, reviews:[{ at:end }] },
    OPEN: { ...ready, gates:[{started_at:start}] },
    OLD: { ...ready, fixes:[end] },
    MISSING: { ...ready, author_done_at:null },
    BAD: { ...ready, author_done_at:'never publish' },
    BOTH: { ...ready, ready_at:end, landed_at:start },
    OWNER: { ...ready, owner_waits:[{start:end,end:start}] },
    FIX: { ...ready, fix_runs:[{dispatched_at:end,done_at:start}] },
    NO_START: { landed_at:end }, NO_END: { ready_at:start }, NEITHER: {},
  });
  const summary = async () => (await (await get()).json()).sources.stamps.value.lanes.one;
  const lane = await summary();
  assert.ok(!JSON.stringify(lane).includes('SAME'));
  assert.match(lane.revision,/^[a-f0-9]{64}$/);
  const scope = {lane:'one',revision:lane.revision};
  const page = async params => {
    const response = await get({...scope,...params});
    assert.equal(response.status,200);
    const data = await response.json();
    assert.equal(data.revision,lane.revision);
    assert.ok(!JSON.stringify(data).includes(root) && !JSON.stringify(data).includes('never publish'));
    return data;
  };
  const first = await page({});
  const last = await page({page:2});
  const rows = [...first.rows,...last.rows];
  assert.equal(first.total,lane.value.rows);
  assert.equal(first.rows.length,10);
  assert.equal(rows.length,13);
  for (const status of ['known','unknown','outside'])
    assert.equal((await page({filter:status})).total,lane.timeSplit[status]);
  for (const [rule,count] of Object.entries(lane.timeSplit.byRule))
    assert.equal((await page({filter:rule})).total,count);
  const same = (await page({q:'same'})).rows;
  assert.deepEqual(same.map(r=>r.source),['queues/one-units.json','extra 1/more.json']);
  assert.equal(same[0].minutes.authoring,30);
  assert.equal(same[1].issue.stage,'review');
  assert.equal(same[1].issue.reason,'reversed');
  assert.equal(same[1].issue.start,Date.parse(end));
  assert.equal(same[1].issue.end,Date.parse(start));
  const row = id => rows.find(r=>r.id===id);
  for (const [id, stage, reason] of [
    ['REVIEW','review','missingStart'],['OPEN','gate','missingEnd'],['OLD','fix','legacy'],
    ['MISSING','author','missingEnd'],['BAD','author','invalid'],['BOTH','unit','reversed'],
    ['OWNER','owner','reversed'],['FIX','fix','reversed'],['NO_START','unit','missingStart'],
    ['NO_END','unit','missingEnd'],['NEITHER','unit','missingBoth'],
  ]) {
    assert.equal(row(id).issue.stage,stage,id);
    assert.equal(row(id).issue.reason,reason,id);
    assert.equal(row(id).minutes,undefined);
  }
  for (const invalid of [{lane:'other'}, {page:0}, {filter:'B'}, {revision:''}, {path:root}])
    assert.equal((await get({...scope,...invalid})).status,400);
  save({NEW:ready});
  advance();
  assert.equal((await page({})).stale,true);
  for(let i=0;i<100 && (await summary()).revision===lane.revision;i++)
    await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal((await get(scope)).status,409);
});

test('process evidence stays off remote servers',async t=>{
  const {get}=await serve(t,true);
  assert.equal((await get({lane:'one'})).status,404);
});

test('matched UTC landing dates share evidence filters, preserve exclusions and reject malformed ranges', async t => {
  const {get, save} = await serve(t);
  save({
    FIRST:{...ready, landed_at:'2026-12-19T00:00:00Z', ready_at:'2026-12-18T23:59:00Z',
      dispatched_at:'2026-12-18T23:59:00Z', author_done_at:'2026-12-19T00:00:00Z'},
    LAST:{...ready, landed_at:'2026-12-20T07:59:59+08:00'},
    NEXT:{...ready, landed_at:'2026-12-20T00:00:00Z'},
    MISSING:{...ready, landed_at:null},
  });
  const reading = (await (await get()).json()).sources.stamps.value.lanes.one;
  const q = {lane:'one', revision:reading.revision,from:'2026-12-19',through:'2026-12-19'};
  const {rows,window} = await (await get(q)).json();
  assert.deepEqual(rows.map(r=>r.id),['FIRST','LAST','SAME']);
  assert.equal(window.count,3);
  assert.equal(window.undated,1);
  assert.equal(window.timeSplit.known,2);
  assert.equal(window.timeSplit.unknown,1);
  assert.equal(window.timeSplit.minutes.authoring,31);
  const filtered = await (await get({...q,filter:'unknown',q:'sam'})).json();
  assert.deepEqual(filtered.window,window);
  assert.deepEqual(filtered.rows.map(r=>r.id),['SAME']);
  for (const from of ['2026-12-20','2026-02-30','', '2026-12-18T10:00Z'])
    assert.equal((await get({...q,from})).status,400);
  assert.equal((await get({lane:q.lane,revision:q.revision,through:q.through})).status,400);
  const empty = await (await get({...q,from:'2020-01-01',through:'2020-01-02'})).json();
  assert.equal(empty.window.count,0);
  assert.equal(empty.window.timeSplit.known,0);
});

test('the units stamped on a lane are listed by name, whole and pinned to one reading (064)', async t => {
  const {get, save} = await serve(t);
  const units = Object.fromEntries(Array.from({length:14},(_,i)=>['U-'+String(i).padStart(2,'0'),{...ready, private:'never publish'}]));
  save({...units, SAME:ready});
  const lane = (await (await get()).json()).sources.stamps.value.lanes.one;
  const q = {lane:'one', revision:lane.revision, list:'ids'};
  const response = await get(q);
  assert.equal(response.status,200);
  const body = await response.json();
  assert.deepEqual(body.unitIds,[...Object.keys(units),'SAME'],'every unit once, though SAME is in two sources');
  assert.equal(body.unnamed,0);
  assert.equal(body.lane,'one');
  assert.equal(body.revision,lane.revision);
  assert.ok(!('rows' in body) && !JSON.stringify(body).includes('never publish'));
  assert.equal((await get({...q,revision:'1'.repeat(64)})).status,409);
  for (const bad of [{list:'rows'},{page:'2'},{q:'U'},{filter:'known'},{lane:'other'}])
    assert.equal((await get({...q,...bad})).status,400,JSON.stringify(bad));
});
