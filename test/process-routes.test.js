// tree-wide: copies test/fixtures/process
/**
 * COMP-COCKPIT-13 U1: GET /api/process over a fixture tree (test/fixtures/process). Real route on a loopback
 * ephemeral port; each row copies the fixture tree to a temp dir (so mtimes are controllable), optionally mutates it,
 * and runs a sequence of requests with a controllable clock. One row table.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachProcessRoutes, resolveProcessSources } from '../server/process-routes.js';
import { resolveCite } from '../lib/efforts-sources.js';
import { attachUnitIndexRoutes, lanesOfProject } from '../server/unit-index-routes.js';
import { pollUntil } from './helpers/poll-until.js';

const FIX = fileURLToPath(new URL('./fixtures/process/', import.meta.url));
const NOW = 1_800_000_000_000;
const TTL = { builder: 10_000, stamps: 10_000 };
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const age = (file, s) => { const t = (NOW - s * 1000) / 1000; utimesSync(file, t, t); };

async function withApp({ mutate = () => {}, remote = false, mount = true }, fn) {
  const root = mkdtempSync(join(tmpdir(), 'process-routes-'));
  cpSync(FIX, root, { recursive: true });
  mutate(root);
  const env = { COMPOSE_OPS_STATUS_DIR: join(root, 'out'), COMPOSE_PROCESS_QUEUES_DIR: join(root, 'queues'), COMPOSE_PROCESS_EXTRA: '', COMPOSE_PROCESS_KPI_HISTORY: join(root, 'kpi-history.jsonl') };
  const app = express();
  const clock = { t: NOW };
  const warns = [];
  const infos = [];
  const mounted = mount ? attachProcessRoutes(app, { remote, env, sources: resolveProcessSources(env), now: () => clock.t, ttlMs: TTL, warn: (m) => warns.push(m), info: (m) => infos.push(m), projectRoot: () => root }) : false;
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const raw = () => fetch(`http://127.0.0.1:${server.address().port}/api/process`);
  const get = async () => { const res = await raw(); assert.equal(res.status, 200); return res.json(); };
  try { await fn({ root, get, raw, clock, warns, infos, mounted }); } finally { server.close(); rmSync(root, { recursive: true, force: true }); }
}

const touchAll = (root) => {
  for (const f of ['master/process.json', 'hub/summary.json', 'main/summary.json']) age(join(root, 'out', f), 0);
};

// [name, options, check]
const ROWS = [
  ['fixture tree: each page value deep-equals its summary.json, table equals process.json, envelope recorded', { mutate: touchAll }, async ({ get, root }) => {
    const body = await get();
    const { builder, stamps } = body.sources;
    assert.equal(builder.error, null);
    for (const name of ['hub', 'main']) {
      assert.deepEqual(builder.value.pages[name].value, readJson(join(root, 'out', name, 'summary.json')), name);
    }
    assert.deepEqual(builder.value.table, readJson(join(root, 'out/master/process.json')));
    assert.equal(builder.value.asOf, '2026-10-30 20:56 local');
    assert.deepEqual(Object.keys(stamps.value.lanes), ['hub', 'main']);
    assert.equal(stamps.value.lanes.main.timeSplit.known, 3);
    assert.deepEqual(stamps.value.lanes.main.timeSplit.byRule, { 'U-a': 1, 'U-b': 1, 'U-c': 1, 'U-d': 1, 'U-e': 1 });
    assert.equal(stamps.value.lanes.main.timeSplit.outside, 1);
    assert.deepEqual(stamps.value.lanes.hub.warnings, ['1 rows skipped (not an object)']);
    // L7: the recorded envelope U2's view test feeds without mounting express (generated time and clock-free)
    const out = fileURLToPath(new URL('./fixtures/process/api-process.json', import.meta.url));
    for (const r of Object.values(body.sources)) { assert.match(r.revision.run, /^[0-9a-f-]{36}$/); r.revision.run = 'run-1'; } // another one per server run
    if (process.env.RECORD_PROCESS_ENVELOPE === '1') writeFileSync(out, `${JSON.stringify(body, null, 2)}\n`);
    assert.deepEqual(readJson(out), body, 'test/fixtures/process/api-process.json is stale: rerun with RECORD_PROCESS_ENVELOPE=1');
  }],
  ['L4: a key missing from summary.json passes through as absent, never 0', { mutate: touchAll }, async ({ get }) => {
    const main = (await get()).sources.builder.value.pages.main.value;
    assert.equal('gate_minutes' in main, false);
    assert.deepEqual(main.no_data, { gate_minutes: 'no data (n=0, needs gates[] stamps with result pass)' });
  }],
  ['stale page: mtime 1801 s old is marked stale, figures kept', { mutate: (root) => { touchAll(root); age(join(root, 'out/hub/summary.json'), 1801); } }, async ({ get }) => {
    const { pages } = (await get()).sources.builder.value;
    assert.equal(pages.hub.stale, true);
    assert.equal(pages.hub.ageS, 1801);
    assert.equal(pages.hub.value.waiting_share.pct, 17);
    assert.equal(pages.main.stale, false);
  }],
  ['failed page: BUILD-FAILED.txt shows beside the last good figures', { mutate: touchAll }, async ({ get }) => {
    const { pages } = (await get()).sources.builder.value;
    assert.deepEqual(pages.main.failed, { time: '2026-10-30 20:50 local', reason: 'summary build raised: fixture reason' });
    assert.equal(pages.main.value.waiting_share.pct, 36);
    assert.equal(pages.hub.failed, null);
  }],
  ['a summary.json that is not JSON is that page\'s error, the other pages render', { mutate: (root) => { touchAll(root); writeFileSync(join(root, 'out/hub/summary.json'), '{nope'); } }, async ({ get }) => {
    const { pages } = (await get()).sources.builder.value;
    assert.equal(pages.hub.value, null);
    assert.equal(pages.hub.error, 'hub: summary.json not JSON');
    assert.equal(pages.main.error, null);
  }],
  ['a page file or a cited report that is a link to a place outside its folder is not read', { mutate: (root) => {
    touchAll(root);
    writeFileSync(join(root, 'outside.json'), '{"secret":"OUTSIDE"}');
    rmSync(join(root, 'out/hub/summary.json'));
    symlinkSync(join(root, 'outside.json'), join(root, 'out/hub/summary.json'));
    mkdirSync(join(root, 'ops/units/U-1'), { recursive: true });
    for (const name of ['report.md', 'wave.stratum.yaml']) symlinkSync(join(root, 'outside.json'), join(root, 'ops/units/U-1', name));
  } }, async ({ get, root }) => {
    const body = await get(), { pages } = body.sources.builder.value;
    assert.equal(pages.hub.value, null);
    assert.match(pages.hub.error, /link to a place outside its folder/);
    assert.equal(pages.main.error, null);
    for (const cite of ['verdict:U-1/report.md:1', 'wave:U-1#file']) {
      const answer = resolveCite(cite, { opsRoot: join(root, 'ops'), targetRoot: root });
      assert.ok(answer.error, cite);
      assert.ok(!JSON.stringify(answer).includes('OUTSIDE'), cite);
    }
  }],
  ['process.json missing: pages are found from the subdirs, the table is unavailable, P1-P5 still serve', { mutate: (root) => rmSync(join(root, 'out/master'), { recursive: true }) }, async ({ get }) => {
    const { builder } = (await get()).sources;
    assert.equal(builder.value.table, null);
    assert.equal(builder.value.tableError, 'master: process.json not found');
    assert.deepEqual(Object.keys(builder.value.pages), ['hub', 'main']);
  }],
  ['status dir missing: builder errors, stamps still served', { mutate: (root) => rmSync(join(root, 'out'), { recursive: true }) }, async ({ get, warns }) => {
    const { builder, stamps } = (await get()).sources;
    assert.equal(builder.value, null);
    assert.equal(builder.error, 'status dir not found');
    assert.equal(stamps.error, null);
    assert.equal(warns[0], '[process] builder unavailable: status dir not found');
    assert.equal(warns.filter((w) => w.includes('builder')).length, 1);
  }],
  ['L6: status dir absent at mount, present on the next load, is served without a restart', { mutate: (root) => renameSync(join(root, 'out'), join(root, 'out-later')) }, async ({ get, root, clock, infos }) => {
    assert.equal((await get()).sources.builder.error, 'status dir not found');
    renameSync(join(root, 'out-later'), join(root, 'out'));
    clock.t += 11_000; // past the ttl: stale-while-revalidate serves the old value once, the refresh runs
    const builder = await pollUntil(async () => { const now = (await get()).sources.builder; return now.error === null && now; }, 'the status dir that came back');
    assert.deepEqual(Object.keys(builder.value.pages), ['hub', 'main']);
    assert.deepEqual(infos, ['[process] builder recovered']);
  }],
  ['queues dir missing: stamps outage with one [process] warn, recovery logs one info', { mutate: (root) => renameSync(join(root, 'queues'), join(root, 'queues-later')) }, async ({ get, root, clock, warns, infos }) => {
    const first = (await get()).sources;
    assert.equal(first.stamps.value, null);
    assert.equal(first.stamps.error, 'queues dir not found');
    assert.equal(first.builder.error, null);
    clock.t += 11_000;
    await get(); await new Promise((r) => setTimeout(r, 50)); // still down: refresh fails again, no second warn
    assert.deepEqual(warns, ['[process] stamps unavailable: queues dir not found']);
    renameSync(join(root, 'queues-later'), join(root, 'queues'));
    clock.t += 11_000;
    await pollUntil(async () => (await get()).sources.stamps.error === null, 'the queues dir that came back');
    assert.deepEqual(infos, ['[process] stamps recovered']);
  }],
  ['a lane file that is not JSON is that lane\'s error, the other lanes render', { mutate: (root) => writeFileSync(join(root, 'queues/hub-units.json'), '{nope') }, async ({ get, warns }) => {
    const { lanes } = (await get()).sources.stamps.value;
    assert.equal(lanes.hub.error, 'hub: not JSON');
    assert.equal(lanes.hub.timeSplit, null);
    assert.equal(lanes.main.error, null);
    assert.equal(warns[0], '[process] hub: not JSON');
  }],
  ['skipped rows and rejected stamps are warned once per change, never silently dropped', {}, async ({ get, warns, clock }) => {
    await get();
    assert.deepEqual(warns, ['[process] hub: 1 rows skipped, 0 units with a rejected stamp', '[process] main: 0 rows skipped, 1 units with a rejected stamp']);
    clock.t += 11_000; await get(); await new Promise((r) => setTimeout(r, 50)); // same counts: no new line
    assert.equal(warns.length, 2);
  }],
  ['single flight: concurrent GETs share one load per source', {}, async ({ get, root }) => {
    const bodies = await Promise.all([get(), get(), get(), get()]);
    assert.equal(new Set(bodies.map((b) => b.sources.builder.ts)).size, 1);
    assert.equal(new Set(bodies.map((b) => b.sources.stamps.ts)).size, 1);
    assert.ok(root);
  }],
  // U5: the daily KPI history behind the tile sparklines (forge/status/kpi-history.jsonl, written by the status builder)
  ['history: no file yet is empty lanes, no warning, nothing logged', {}, async ({ get, warns }) => {
    const { history } = (await get()).sources;
    assert.deepEqual(history.value, { lanes: {}, warnings: [] });
    assert.equal(history.error, null);
    assert.deepEqual(warns.filter((w) => w.includes('history')), []);
  }],
  ['history: two lanes, oldest first, a later line for the same day wins, a bad value reads null', { mutate: (root) => writeFileSync(join(root, 'kpi-history.jsonl'), [
    { date: '2026-10-31', lane: 'hub', waiting_share: 17, first_pass_clean: 40, review_rounds: 1, gate_minutes: null, standard: 97.6 },
    { date: '2026-10-30', lane: 'hub', waiting_share: 19, first_pass_clean: 38.5, review_rounds: 1, gate_minutes: null, standard: 97 },
    { date: '2026-10-31', lane: 'main', waiting_share: 36, first_pass_clean: 37, review_rounds: 'one', gate_minutes: 1, standard: 86.5 },
    { date: '2026-10-31', lane: 'hub', waiting_share: 18, first_pass_clean: 40, review_rounds: 1, gate_minutes: null, standard: 97.6 },
  ].map((r) => JSON.stringify(r)).join('\n')) }, async ({ get }) => {
    const { lanes, warnings } = (await get()).sources.history.value;
    assert.deepEqual(Object.keys(lanes).sort(), ['hub', 'main']);
    assert.deepEqual(lanes.hub.map((p) => [p.date, p.waiting_share]), [['2026-10-30', 19], ['2026-10-31', 18]]);
    assert.deepEqual(lanes.main, [{ date: '2026-10-31', waiting_share: 36, first_pass_clean: 37, review_rounds: null, gate_minutes: 1, standard: 86.5 }]);
    assert.deepEqual(warnings, []);
  }],
  ['history: a line that is not JSON or has no lane is skipped and counted, the rest serve', { mutate: (root) => writeFileSync(join(root, 'kpi-history.jsonl'),
    `{nope\n${JSON.stringify({ date: '2026-10-31', waiting_share: 1 })}\n${JSON.stringify({ date: '2026-10-31', lane: 'hub', waiting_share: 17 })}\n`) }, async ({ get }) => {
    const { history } = (await get()).sources;
    assert.deepEqual(history.value.lanes.hub.map((p) => p.waiting_share), [17]);
    assert.deepEqual(history.value.warnings, ['2 history lines skipped (not JSON, or no date or lane)']);
  }],
  ['history: a read failure other than a missing file names the code and the source, never the absolute path (response and log)', { mutate: (root) => mkdirSync(join(root, 'kpi-history.jsonl')) }, async ({ get, warns, root }) => {
    const { history } = (await get()).sources;
    assert.equal(history.value, null);
    assert.match(history.error, /^history: could not read the KPI history file \(EISDIR\)$/);
    const logged = warns.filter((w) => w.includes('history'));
    assert.equal(logged.length, 1);
    for (const text of [history.error, ...logged]) { assert.ok(!text.includes(homedir())); assert.ok(!text.includes(root)); }
  }],
  ['history: at most the last 30 days per lane', { mutate: (root) => writeFileSync(join(root, 'kpi-history.jsonl'),
    Array.from({ length: 35 }, (_, i) => JSON.stringify({ date: `2026-09-${String(i + 1).padStart(2, '0')}`.replace(/^2026-09-3([1-5])$/, '2026-10-0$1'), lane: 'hub', waiting_share: i })).join('\n')) }, async ({ get }) => {
    const hub = (await get()).sources.history.value.lanes.hub;
    assert.equal(hub.length, 30);
    assert.deepEqual([hub[0].waiting_share, hub[29].waiting_share], [5, 34]);
  }],
  ['remote mode mounts nothing', { remote: true }, async ({ raw, mounted }) => {
    assert.equal(mounted, false);
    assert.equal((await raw()).status, 404);
  }],
];

describe('GET /api/process', () => {
  for (const [name, opts, check] of ROWS) it(name, () => withApp(opts, check));
});

// ---------------------------------------------------------------------------
// COMP-COCKPIT-UNIT-INDEX-1: GET /api/units/index. One row table over a tmp queues dir, tmp units dir, tmp status root.
// ---------------------------------------------------------------------------
const IDX_NOW = Date.parse('2026-10-31T12:00:00Z');
const H = (h) => new Date(IDX_NOW - h * 3600_000).toISOString();

const indexRoot = (lanes, { briefs = {}, glossary = null, corrupt = [] } = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'unit-index-'));
  mkdirSync(join(root, 'queues'), { recursive: true });
  mkdirSync(join(root, 'status/out'), { recursive: true });
  mkdirSync(join(root, 'status/configs'), { recursive: true });
  mkdirSync(join(root, 'status/data/f'), { recursive: true });
  for (const [lane, units] of Object.entries(lanes)) writeFileSync(join(root, 'queues', `${lane}-units.json`), JSON.stringify({ units }));
  for (const lane of corrupt) writeFileSync(join(root, 'queues', `${lane}-units.json`), '{nope');
  for (const [id, text] of Object.entries(briefs)) { mkdirSync(join(root, 'units', id), { recursive: true }); writeFileSync(join(root, 'units', id, 'brief.md'), text); }
  if (glossary) {
    writeFileSync(join(root, 'status/configs/f.json'), JSON.stringify({ glossary: 'data/f/glossary.json' }));
    writeFileSync(join(root, 'status/data/f/glossary.json'), JSON.stringify(glossary));
  }
  return root;
};

async function withIndex(root, query, fn) {
  const env = { COMPOSE_OPS_STATUS_DIR: join(root, 'status/out'), COMPOSE_PROCESS_QUEUES_DIR: join(root, 'queues'), COMPOSE_PROCESS_EXTRA: '' };
  const app = express();
  attachUnitIndexRoutes(app, { env, sources: resolveProcessSources(env), now: () => IDX_NOW });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/units/index${query}`);
    await fn(res.status, await res.json());
  } finally { server.close(); rmSync(root, { recursive: true, force: true }); }
}

const byId = (body, id) => body.units.find((u) => u.id === id);
const landed = { ready_at: H(30), dispatched_at: H(29), author_done_at: H(28), review_r1_done_at: H(27), gate_done_at: H(26), landed_at: H(25), deployed_at: H(24) };

const INDEX_ROWS = [
  ['title from the stamp row wins over goal', () => indexRoot({ f: [{ id: 'A', title: 'T', goal: 'G' }] }), '', (s, b) => {
    assert.equal(s, 200); assert.deepEqual([byId(b, 'A').title, byId(b, 'A').titleSource], ['T', 'stamp']);
  }],
  ['title from goal', () => indexRoot({ f: [{ id: 'A', goal: 'G' }] }, { glossary: { A: 'gl' } }), '', (s, b) => {
    assert.deepEqual([byId(b, 'A').title, byId(b, 'A').titleSource], ['G', 'goal']);
  }],
  ['title from the lane glossary, returned merged', () => indexRoot({ f: [{ id: 'A' }] }, { glossary: { A: 'Plain words.' } }), '', (s, b) => {
    assert.deepEqual([byId(b, 'A').title, byId(b, 'A').titleSource], ['Plain words.', 'glossary']);
    assert.deepEqual(b.glossary.f, { A: 'Plain words.' });
  }],
  ['title from the brief, ID prefix stripped', () => indexRoot({ f: [{ id: 'A-1' }] }, { briefs: { 'A-1': '# A-1: Do the thing [x]\nbody' } }), '', (s, b) => {
    assert.deepEqual([byId(b, 'A-1').title, byId(b, 'A-1').titleSource], ['Do the thing [x]', 'brief']);
  }],
  ['no title anywhere is null, none', () => indexRoot({ f: [{ id: 'A' }] }), '', (s, b) => {
    assert.deepEqual([byId(b, 'A').title, byId(b, 'A').titleSource], [null, 'none']);
  }],
  ['waiting review, and the stamp fallbacks from lists', () => indexRoot({ f: [
    { id: 'R', author_done_at: H(2) },
    { id: 'L', ready_at: H(5), reviews: [{ at: H(4) }, { at: H(3) }], gates: [{ done_at: H(2) }], deploys: [{ at: H(1) }], landed_at: H(1) },
  ] }), '', (s, b) => {
    assert.equal(byId(b, 'R').waiting, 'review');
    assert.deepEqual([byId(b, 'L').waiting, byId(b, 'L').reviewDoneAt, byId(b, 'L').gateDoneAt, byId(b, 'L').deployedAt], [null, H(3), H(2), H(1)]);
  }],
  ['waiting owner beats review; a closed wait does not count', () => indexRoot({ f: [
    { id: 'O', author_done_at: H(2), owner_waits: [{ qid: 'q', start: H(1) }] },
    { id: 'C', author_done_at: H(2), review_done_at: H(1), owner_waits: [{ qid: 'q', start: H(2), end: H(1) }] },
  ] }), '', (s, b) => {
    assert.equal(byId(b, 'O').waiting, 'owner');
    assert.equal(byId(b, 'C').waiting, null);
  }],
  ['coverage counts landings in 48 h; n 0 gives pct null, never 0', () => indexRoot({
    f: [{ id: 'A', title: 'a', ...landed }, { id: 'B', ...landed, review_r1_done_at: null, landed_at: H(26) }, { id: 'OLD', landed_at: H(100) }],
    g: [{ id: 'X', ready_at: H(1) }],
  }), '', (s, b) => {
    assert.equal(b.coverage.f.n, 2);
    assert.equal(b.coverage.f.pct.review, 50);
    assert.equal(b.coverage.f.pct.landed, 100);
    assert.equal(b.coverage.f.pct.title, 50);
    assert.deepEqual([b.coverage.g.n, b.coverage.g.pct.landed], [0, null]);
    assert.equal(typeof b.ageS, 'number');
  }],
  ['?lane filters units', () => indexRoot({ f: [{ id: 'A' }], g: [{ id: 'B' }] }), '?lane=g', (s, b) => {
    assert.deepEqual(b.units.map((u) => u.id), ['B']);
    assert.ok(b.coverage.f);
  }],
  ['bad lane name is 400', () => indexRoot({ f: [{ id: 'A' }] }), '?lane=../x', (s) => assert.equal(s, 400)],
  ['one corrupt stamp file errors that lane only', () => indexRoot({ f: [{ id: 'A' }] }, { corrupt: ['bad'] }), '', (s, b) => {
    assert.equal(s, 200);
    assert.equal(b.coverage.bad.error, 'bad: not JSON');
    assert.deepEqual(b.units.map((u) => u.id), ['A']);
  }],
];

describe('GET /api/units/index', () => {
  for (const [name, mk, query, check] of INDEX_ROWS) it(name, () => withIndex(mk(), query, check));
});

it('A13-F10: a lane belongs to the project that holds its records, or that sits beside them', () => {
  const sources = { queuesDir: '/w/Mem/ops/queues', extra: [['forge', '/w/forge/status/units.json']] };
  const of = (root) => lanesOfProject(['a', 'b', 'forge'], root, sources);
  assert.deepEqual(of('/w/Mem'), ['a', 'b']);
  assert.deepEqual(of('/w/Mem/ops'), ['a', 'b']);
  assert.deepEqual(of('/w/forge/compose'), ['forge']);
  assert.deepEqual(of('/w/Mem-twin'), []);
  assert.deepEqual(of('/old/Mem'), []);
});

it('A13-F10: a lane whose file broke still counts as the project\'s, and says so', async () => {
  const root = indexRoot({ f: [{ id: 'TEST-OK' }] }, { corrupt: ['g'] });
  const env = { COMPOSE_OPS_STATUS_DIR: join(root, 'status/out'), COMPOSE_PROCESS_QUEUES_DIR: join(root, 'queues'), COMPOSE_PROCESS_EXTRA: '' };
  const read = async (project) => {
    const app = express();
    attachUnitIndexRoutes(app, { env, sources: resolveProcessSources(env), now: () => IDX_NOW, getRoot: () => project });
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    try { return await (await fetch(`http://127.0.0.1:${server.address().port}/api/units/index`)).json(); } finally { server.close(); }
  };
  const elsewhere = mkdtempSync(join(tmpdir(), 'unit-index-other-'));
  try {
    const own = await read(root);
    assert.deepEqual(own.projectLanes.filter((l) => ['f', 'g'].includes(l)).sort(), ['f', 'g']);
    assert.equal(own.projectQueues, true);
    assert.match(own.coverage.g.error, /not JSON/);
    const other = await read(elsewhere);
    assert.deepEqual(other.projectLanes.filter((l) => ['f', 'g'].includes(l)), []);
    assert.equal(other.projectQueues, false);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(elsewhere, { recursive: true, force: true }); }
});

it('the first index after returning includes new landings even inside the warm cache window', async () => {
  const root = indexRoot({ f: [{ id: 'TEST-RETURN' }] });
  const app = express();
  let clock = IDX_NOW;
  const env = { COMPOSE_OPS_STATUS_DIR:join(root,'status/out'), COMPOSE_PROCESS_QUEUES_DIR:join(root,'queues'), COMPOSE_PROCESS_EXTRA:'' };
  attachUnitIndexRoutes(app, { env, sources:resolveProcessSources(env), now:() => clock });
  const server = await new Promise(resolve => { const s = app.listen(0,'127.0.0.1',() => resolve(s)); });
  try {
    const read = async (after) => {
      const headers = after ? { 'X-Compose-Visit-After': String(after) } : {};
      const res = await fetch('http://127.0.0.1:'+server.address().port+'/api/units/index',{headers});
      assert.equal(res.status,200);
      return res.json();
    };
    for (const delay of [3000,123000]) {
      const before = await read();
      const left = clock + 100;
      const at = new Date(left+2000).toISOString();
      writeFileSync(join(root,'queues/f-units.json'), JSON.stringify({units:[{id:'TEST-RETURN',landed_at:at}]}));
      clock += delay;
      const [a,b] = await Promise.all([read(left),read(left)]);
      assert.notEqual(before.asOf,a.asOf);
      for (const body of [a,b]) assert.equal(byId(body,'TEST-RETURN').landedAt,at);
      clock += 1000;
      assert.equal((await read(left)).asOf,a.asOf);
    }
  } finally { server.close(); rmSync(root,{recursive:true,force:true}); }
});

it('A02-N1: asked for news after the answer it already gave, the index is read again', async () => {
  const root = indexRoot({ f: [{ id: 'TEST-RETURN' }] });
  const app = express();
  let clock = IDX_NOW;
  const env = { COMPOSE_OPS_STATUS_DIR: join(root, 'status/out'), COMPOSE_PROCESS_QUEUES_DIR: join(root, 'queues'), COMPOSE_PROCESS_EXTRA: '' };
  // Each look at the clock is later than the one before, as in life: a read ends after the time it covers.
  attachUnitIndexRoutes(app, { env, sources: resolveProcessSources(env), now: () => (clock += 5) });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const read = async (after) => (await fetch(`http://127.0.0.1:${server.address().port}/api/units/index`, { headers: after ? { 'X-Compose-Visit-After': String(after) } : {} })).json();
    const shown = await read();
    const at = new Date(clock + 1000).toISOString();
    writeFileSync(join(root, 'queues/f-units.json'), JSON.stringify({ units: [{ id: 'TEST-RETURN', landed_at: at }] }));
    clock += 3000;
    const next = await read(Date.parse(shown.asOf)); // the last visit is the time the shown answer covers
    assert.ok(Date.parse(next.asOf) > Date.parse(shown.asOf));
    assert.equal(byId(next, 'TEST-RETURN').landedAt, at);
  } finally { server.close(); rmSync(root, { recursive: true, force: true }); }
});
