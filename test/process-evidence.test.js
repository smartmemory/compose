import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Ajv from 'ajv';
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

// The made-up lanes of the acceptance check T6 (Singapore times, landing dates in UTC).
const sg = (day, time) => '2026-12-' + day + 'T' + time + ':00+08:00';
const unitOf = (day, [readyAt, startAt, written, landed], more = {}) => ({ ready_at:sg(day,readyAt), dispatched_at:sg(day,startAt),
  author_done_at:sg(day,written), landed_at:sg(day,landed), ...more });
const reviewed = (day, from, to, round, verdict) => ({round, verdict, dispatched_at:sg(day,from), at:sg(day,to)});
const gated = (day, from, to) => [{started_at:sg(day,from), done_at:sg(day,to)}];

test('a period carries quality, rework and gate time with sample size and missing values (T6)', async t => {
  const {get, save} = await serve(t);
  save({
    A2:unitOf(21,['09:00','09:00','11:00','13:00'],{author_model:'opus', private:'never publish', gates:gated(21,'12:30','12:45'),
      reviews:[reviewed(21,'11:00','11:30',1,'NOT CLEAN'), reviewed(21,'12:15','12:30',2,'CLEAN')],
      fix_runs:[{round:1,dispatched_at:sg(21,'11:30'),done_at:sg(21,'12:15')}]}),
    A3:unitOf(22,['09:00','09:00','10:00','11:40'],{gates:gated(22,'11:30','11:40'), reviews:[reviewed(22,'09:30','10:30',1,'CLEAN')]}),
    A4:{ready_at:sg(21,'09:00'), landed_at:sg(21,'10:00')},
  });
  const reading = (await (await get()).json()).sources.stamps.value.lanes.one;
  const q = {lane:'one', revision:reading.revision, from:'2026-12-21', through:'2026-12-21'};
  const body = await (await get(q)).json();
  const {measures} = body.window;
  assert.equal(body.window.count,2);
  assert.deepEqual(measures.firstReview,{known:1,none:1,unreadable:0,clean:0,share:null});
  assert.deepEqual(measures.gate,{known:1,none:1,unreadable:0,total:15,typical:null,least:15,most:15});
  assert.deepEqual(measures.fixRounds,{known:1,none:1,unreadable:0,total:1,typical:null,least:1,most:1});
  assert.deepEqual(measures.models,{opus:1});
  assert.deepEqual(body.rows.find(r=>r.id==='A2').measures.gate,{value:15,missing:null}, 'each work item shows what it added');
  assert.deepEqual(body.rows.find(r=>r.id==='A4').measures.gate,{value:null,missing:'none'});
  assert.ok(!JSON.stringify(body).includes('never publish'));
  const none = await (await get({...q,from:'2026-12-25',through:'2026-12-25'})).json();
  assert.equal(none.window.measures.gate.total,null,'no observation is not 0');
  assert.equal(none.window.measures.firstReview.share,null);
});

test('a period can be narrowed to one kind of work, and the figures count only that kind (LEARNING-21)', async t => {
  const {get, save} = await serve(t);
  const gate = [{started_at:start, done_at:end}];
  save({
    NEW1:{...ready, work_kind:'author', gates:gate}, NEW2:{...ready, work_kind:'author'},
    DOC:{...ready, work_kind:'doc', gates:gate}, ODD:{...ready, work_kind:'never publish'}, OLD:ready,
    LATER:{...ready, work_kind:'author', landed_at:'2026-12-21T11:30:00Z'},
  });
  const reading = (await (await get()).json()).sources.stamps.value.lanes.one;
  const q = {lane:'one', revision:reading.revision, from:'2026-12-19', through:'2026-12-19'};
  const read = async more => { const res = await get({...q,...more}); assert.equal(res.status,200); return res.json(); };
  const contract = JSON.parse(readFileSync(new URL('../docs/features/COMP-ROOM-LEARNING/lane-comparison-contract.json',import.meta.url),'utf8'));
  const valid = new Ajv({strict:false}).compile(contract);
  const whole = await read({});
  assert.equal(whole.window.kind,null);
  assert.deepEqual(whole.window.kinds,{author:2,doc:1});
  assert.equal(whole.window.kindMissing,3,'no kind, an unreadable one and the unit of the second source');
  const fresh = await read({kind:'author'});
  assert.deepEqual(fresh.rows.map(r=>r.id),['NEW1','NEW2']);
  assert.equal(fresh.window.count,2);
  assert.equal(fresh.window.timeSplit.known,2);
  assert.equal(fresh.window.measures.gate.known,1);
  assert.equal(fresh.window.kind,'author');
  assert.deepEqual([fresh.window.kinds,fresh.window.kindMissing],[whole.window.kinds,3],'the counts of the period stay whole');
  const open = await read({kind:'unknown'});
  assert.deepEqual(open.rows.map(r=>r.id),['ODD','OLD','SAME']);
  assert.ok(open.rows.every(r=>r.measures.kind===null));
  assert.equal((await read({kind:'spike'})).window.count,0);
  for (const body of [whole,fresh,open]) {
    assert.ok(valid(body.window),JSON.stringify(valid.errors));
    assert.ok(!JSON.stringify(body).includes('never publish'));
  }
  for (const kind of ['','chore',['author','doc']])
    assert.equal((await get([...Object.entries(q),...[kind].flat().map(k=>['kind',k])])).status,400);
  assert.equal((await get({lane:'one',revision:reading.revision,kind:'author'})).status,400,'a kind needs a period');
});
