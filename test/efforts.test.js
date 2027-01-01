// tree-wide: copies test/fixtures/efforts
/**
 * efforts.test.js — COMP-EFFORTS-MODEL-1: the efforts model and its routes, on made-up fixtures
 * (test/fixtures/efforts/, in the shape of real files). Every test works in an mkdtemp copy; nothing reads or
 * writes a live store, spawns a process or opens a network port other than a loopback listener on port 0.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import YAML from 'yaml';
import Ajv2020 from 'ajv/dist/2020.js';
import { buildEfforts, namesAThing, releasePairs } from '../lib/efforts.js';
import { createSourceFileCache, readEffortsSources, resolveCite } from '../lib/efforts-sources.js';
import { attachEffortsRoutes } from '../server/efforts-routes.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures', 'efforts');
const NOW = Date.parse('2026-12-14T02:00:00Z');
const RUN = 'a8509449-1f84-43dd-bcff-4fef5cd0ed82';
const DESK = 'NAPKIN-CARD-TYPES-WAVE-1';
const BOARDS = 'LADDER-BOARDS-WAVE-1';
const REL = 'REL-BADGER-2026-12-13';
const schema = JSON.parse(readFileSync(join(HERE, '..', 'contracts', 'efforts.schema.json'), 'utf8'));
const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'efforts-'));
  cpSync(FIX, root, { recursive: true });
  // Directory iteration order and copy timestamps do not encode the release sequence.
  for (const [file, ms] of [['report.md', NOW - 60000], ['report-core-ship.md', NOW]]) {
    utimesSync(join(root, 'ops', 'units', REL, file), new Date(ms), new Date(ms));
  }
  const paths = { opsRoot: join(root, 'ops'), targetRoot: join(root, 'target'), stratumRoot: join(root, 'flows'), claimsDir: join(root, 'claims'), ownerQueueFile: join(root, 'ops', 'coordination', 'owner-queue.jsonl') };
  return { root, paths, done: () => rmSync(root, { recursive: true, force: true }) };
}
async function model(paths, extra = {}) {
  const warnings = [];
  const src = await readEffortsSources({ ...paths, now: NOW, warn: (w) => warnings.push(w), ...extra });
  return { doc: buildEfforts(src), warnings };
}
const effort = (doc, id) => doc.efforts.find((e) => e.id === id);
const allLines = (doc) => [doc.opening, ...doc.waiting.map((w) => w.line), ...doc.efforts.flatMap((e) => [e.line, ...e.pieces.map((p) => p.line)])].map((l) => l.text);

test('the model fits contracts/efforts.schema.json', async () => {
  const s = sandbox();
  try {
    const { doc } = await model(s.paths, { loadSeats: async () => ({ seats: [{ label: 'seat1', five_h: { used_pct: 40 }, seven_d: { used_pct: 70 } }] }) });
    assert.ok(validate(doc), JSON.stringify(validate.errors));
    // COMP-OVERVIEW-1: both windows, labelled, and the reader's status; room (the tighter window) kept for older readers
    assert.deepEqual(doc.seats, { line: 'Room left: seat1 5h 60% left, 7d 30% left', bars: [{ name: 'seat1', room: 30, id: 'seat1', fiveH: { left: 60, resetsAt: null }, sevenD: { left: 30, resetsAt: null }, status: 'active' }] });
  } finally { s.done(); }
});

test('rule 1: a wave with a claims record is one effort, its steps in file order, states from the Stratum run', async () => {
  const s = sandbox();
  try {
    const { doc } = await model(s.paths);
    const e = effort(doc, DESK);
    assert.equal(e.kind, 'wave');
    assert.equal(e.name, 'the sample card types, on one shared layout');
    const steps = YAML.parse(readFileSync(join(FIX, 'ops', 'units', DESK, 'wave.stratum.yaml'), 'utf8')).flows.wave.steps.map((x) => DESK + '#' + x.id);
    assert.deepEqual(e.pieces.map((p) => p.id), steps);
    const st = Object.fromEntries(e.pieces.map((p) => [p.id.split('#')[1], p.state]));
    assert.equal(st.build_envelope, 'done');      // succeeded
    assert.equal(st.build_your_list, 'done');     // succeeded
    assert.equal(st.build_look_at_this, 'next');  // ready, no claim
    assert.equal(st.build_try_it, 'wait');        // pending
    assert.equal(e.pieces[0].today.unit, 'NAPKIN-CARD-ENVELOPE-1');
    assert.match(e.pieces[0].line.text, /done at 73991f940b7c/);
    assert.deepEqual(e.pieces[0].recorded, { run: RUN, step: 'build_envelope', number: 1, at: '2026-12-13T08:28:58.737Z' });
    assert.equal(e.pieces[2].recorded, undefined);
    assert.deepEqual(e.pieces[0].workflow, { run: RUN, step: 'build_envelope', wave: DESK });
    assert.deepEqual(e.pieces[2].workflow, { run: RUN, step: 'build_look_at_this', wave: DESK });
    assert.equal(e.pieces[0].doneAt, '2026-12-13T08:28:58.737Z');
    assert.equal('doneAt' in e.pieces[2], false, 'only a finished step has a finish time');
    assert.equal(e.vis.kind, 'steps');
    assert.equal(e.vis.total, steps.length);
  } finally { s.done(); }
});

test('a run file with a different internal ID cannot supply a task link or a recorded attempt', async () => {
  const s = sandbox();
  try {
    const file = join(s.paths.stratumRoot, RUN + '.json');
    const original = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(original.id, RUN);
    const originalPieces = effort((await model(s.paths)).doc, DESK).pieces;
    assert.ok(originalPieces.some(p => p.workflow && p.recorded));
    writeFileSync(file, JSON.stringify({ ...original, id: 'unrelated-run' }));
    const pieces = effort((await model(s.paths)).doc, DESK).pieces;
    assert.deepEqual(pieces.map(p => p.id), originalPieces.map(p => p.id));
    assert.ok(pieces.every(p => !p.workflow && !p.recorded));
  } finally { s.done(); }
});

test('A02-N3: a step whose unit folder is gone says so; the others do not', async () => {
  const s = sandbox();
  try {
    const gone = 'NAPKIN-CARD-ENVELOPE-1';
    const units = join(s.paths.opsRoot, 'units');
    for (const p of effort((await model(s.paths)).doc, DESK).pieces) if (p.today.unit) mkdirSync(join(units, p.today.unit), { recursive: true });
    rmSync(join(units, gone), { recursive: true });
    const { doc } = await model(s.paths);
    assert.ok(validate(doc), JSON.stringify(validate.errors));
    assert.deepEqual(effort(doc, DESK).pieces.filter((p) => p.today.gone).map((p) => p.today.unit), [gone]);
  } finally { s.done(); }
});

test('rule 1: a recent wave file named in the ledger with no Stratum run says so in words', async () => {
  const s = sandbox();
  try {
    const { doc } = await model(s.paths);
    const e = effort(doc, BOARDS);
    assert.equal(e.state, 'next');
    assert.ok(e.pieces.some((p) => /no Stratum run yet/.test(p.line.text)));
    assert.ok(e.pieces.every(p => !p.workflow));
  } finally { s.done(); }
});

test('rule 2: a release effort takes repo=value pairs from its VERDICT lines, the newer report winning per repo', async () => {
  const s = sandbox();
  try {
    let { doc } = await model(s.paths);
    let e = effort(doc, REL);
    assert.equal(e.kind, 'release');
    assert.equal(e.name, 'Release 3.1.4');
    assert.equal(e.vis.kind, 'chain');
    const core = e.pieces.find((p) => p.name === 'core');
    assert.equal(core.state, 'done');
    assert.match(core.line.text, /core: shipped at 44e48374ee49/);
    assert.equal(e.pieces.find((p) => p.name === 'pypi').state, 'done');
    const r = resolveCite(core.line.cites[0], s.paths);
    assert.match(r.text, /^VERDICT: RELEASED core=44e48374ee49/);
    // Without the later ship report, the earlier VERDICT holds core: the effort is held and the opening names it.
    unlinkSync(join(s.paths.opsRoot, 'units', REL, 'report-core-ship.md'));
    ({ doc } = await model(s.paths));
    e = effort(doc, REL);
    assert.equal(e.state, 'held');
    assert.match(e.pieces.find((p) => p.name === 'core').line.text, /core: held, H1 empty input is not refused/);
    assert.equal(e.name, 'one bundled sample release (core + PyPI, service + common, web, app)'); // no version in the older VERDICT: the brief title
    assert.ok(doc.opening.text.includes(e.name + ' is held'), doc.opening.text);
    assert.ok(!doc.opening.text.includes('..'), doc.opening.text);
  } finally { s.done(); }
});

test('releasePairs keeps repo pairs only: a sha, held:<why>, and yes/no for publish keys', () => {
  assert.deepEqual(releasePairs('VERDICT: LOCAL-PATH steps=929 pass=929 core=44e48374ee49 pypi=no retry_fix=in').map((p) => [p.repo, p.state]), [['core', 'done'], ['pypi', 'wait']]);
});

test('rule 3 (COMP-OVERVIEW-1): a mapped unit with no recorded feature is its own effort in its work-map area', async () => {
  const s = sandbox();
  try {
    const { doc } = await model(s.paths);
    // No roadmap records in this sandbox: each Compose unit is its own effort in area 5, named from work-map.md.
    for (const id of ['COMP-PREPUSH-TOUCHED-TESTS-1', 'COMP-ROADMAP-SM-MIRROR-1']) {
      const e = effort(doc, 'unit:' + id);
      assert.equal(e.kind, 'unit');
      assert.equal(e.area, '5');
      assert.deepEqual(e.pieces.map((p) => p.id), [id]);
    }
    assert.equal(doc.areas.find((a) => a.id === '5').name, 'Compose');
    assert.equal(doc.areas.find((a) => a.id === '4').name, 'Copper bridge');
    // no block is repeated as its own effort, no catch-all bucket, and a unit already in a wave is not repeated
    assert.ok(!doc.efforts.some((e) => e.kind === 'block' || /outside the work map/.test(e.name)));
    assert.ok(!doc.efforts.some((e) => e.kind !== 'wave' && e.pieces.some((p) => p.id === 'NAPKIN-CARD-ENVELOPE-1')));
  } finally { s.done(); }
});

test('rule 4 and the asks: an open ask naming an effort makes it "you" and draws an edge; an unattached ask is its own effort', async () => {
  const s = sandbox();
  try {
    const { doc } = await model(s.paths);
    assert.equal(effort(doc, DESK).state, 'you');
    assert.ok(doc.edges.some((g) => g.from === 'ask:napkin-card-order-fixture' && g.to === DESK && g.cite === 'ask:napkin-card-order-fixture'));
    assert.equal(effort(doc, 'ask:nightly-core-tests-2026-10-11-033000').kind, 'ask');
    const w = doc.waiting.find((x) => x.id === 'napkin-card-order-fixture');
    assert.equal(w.src, 'owner-queue');               // the queue row wins over the records-store duplicate
    assert.deepEqual(w.options.map((o) => o.value), ['a', 'b']);
    assert.ok(doc.waiting.some((x) => x.id === 'SAMPLE-NEXT-DATE' && x.src === 'records'));
    assert.equal(doc.waiting.length, 3);
    assert.match(doc.opening.text, /^3 choices wait on you: /);
  } finally { s.done(); }
});

test('rule 5: beats are ledger rows naming the effort or a piece unit, newest last; an OWNER row is kind you', async () => {
  const s = sandbox();
  try {
    const { doc } = await model(s.paths);
    const beats = effort(doc, DESK).beats;
    assert.ok(beats.length >= 2);
    assert.ok(beats.every((b, i) => i === 0 || Date.parse(beats[i - 1].at) <= Date.parse(b.at)));
    assert.ok(beats.some((b) => b.kind === 'you' && /OWNER/.test(b.text)));
    assert.ok(beats.every((b) => /^ledger:2026-12-13:[A-Za-z0-9]+$/.test(b.cite)));
    const r = resolveCite(beats[0].cite, s.paths);
    assert.equal(r.line > 0, true);
    assert.match(r.text, /NAPKIN-CARD/);
  } finally { s.done(); }
});

test('rule 6 and 7: parked rows come from work-map.md; "since" filters done, a first visit says so in words', async () => {
  const s = sandbox();
  try {
    let { doc } = await model(s.paths);
    assert.deepEqual(doc.parked.map((p) => p.name), ['Orchard', 'Paper lanterns']);
    assert.equal(resolveCite(doc.parked[0].cite, s.paths).text.startsWith('Orchard'), true);
    assert.deepEqual(doc.done, []);
    assert.match(doc.doneNote, /first visit/);
    ({ doc } = await model(s.paths, { since: '2026-12-13T09:00:00Z' }));
    const texts = doc.done.map((d) => d.text);
    assert.ok(texts.some((t) => t.startsWith('Your list')), texts.join(' | '));       // done 10:19Z
    assert.ok(!doc.done.some((d) => d.cite === 'wave:' + DESK + '#build_envelope'), texts.join(' | ')); // done 08:28Z, before since
    assert.ok(doc.done.every((d) => Date.parse(d.at) > Date.parse('2026-12-13T09:00:00Z')));
  } finally { s.done(); }
});

test('N1: every line names a thing; a bare count fails the check', async () => {
  assert.equal(namesAThing('3 held'), false);
  assert.equal(namesAThing('2 of 11 steps done'), false);
  assert.equal(namesAThing('Release 3.1.4: core held'), true);
  const s = sandbox();
  try {
    const { doc } = await model(s.paths, { since: '2026-12-13T09:00:00Z' });
    for (const t of [...allLines(doc), ...doc.done.map((d) => d.text), ...doc.efforts.map((e) => e.name)]) assert.ok(namesAThing(t), 'bare: ' + t);
  } finally { s.done(); }
});

test('edges come only from sources: wave "after" lists and open asks', async () => {
  const s = sandbox();
  try {
    const { doc } = await model(s.paths);
    const want = new Set();
    for (const w of [DESK, BOARDS]) {
      const steps = YAML.parse(readFileSync(join(FIX, 'ops', 'units', w, 'wave.stratum.yaml'), 'utf8')).flows.wave.steps;
      for (const st of steps) for (const a of st.after ?? []) want.add(w + '#' + a + '>' + w + '#' + st.id);
    }
    for (const g of doc.edges) {
      if (g.from.startsWith('ask:')) assert.equal(g.cite, g.from);
      else assert.ok(want.has(g.from + '>' + g.to), 'edge with no source: ' + g.from + ' -> ' + g.to);
    }
    assert.equal(doc.edges.filter((g) => !g.from.startsWith('ask:')).length, want.size);
  } finally { s.done(); }
});

test('N10: an unreadable Stratum flow names itself; its effort says so in words; the rest is unchanged', async () => {
  const s = sandbox();
  try {
    const base = (await model(s.paths)).doc;
    writeFileSync(join(s.paths.stratumRoot, RUN + '.json'), '{ not json');
    const { doc, warnings } = await model(s.paths);
    assert.equal(doc.sources.stratum.ok, false);
    assert.match(doc.sources.stratum.why, new RegExp(DESK + ' run unreadable'));
    const e = effort(doc, DESK);
    assert.match(e.line.text, /Stratum run a8509449-1f84-43dd-bcff-4fef5cd0ed82 could not be read/);
    assert.ok(e.pieces.every((p) => /state unknown/.test(p.line.text)));
    // A02-F3: unknown, never coded as waiting
    assert.deepEqual([...new Set(e.pieces.map((p) => p.state))], ['unknown']);
    assert.equal(e.state, 'you'); // an open ask names it, which wins (rule 4)
    const noAsk = (await model({ ...s.paths, ownerQueueFile: null })).doc;
    assert.equal(effort(noAsk, DESK).state, 'unknown');
    assert.ok(validate(doc), JSON.stringify(validate.errors));
    assert.ok(warnings.some((w) => /WARNING NAPKIN-CARD-TYPES-WAVE-1: Stratum run unreadable/.test(w)));
    const others = (d) => JSON.stringify(d.efforts.filter((x) => x.id !== DESK));
    assert.equal(others(doc), others(base));
  } finally { s.done(); }
});

test('A02-N9: a wave of other operations on this computer is neither shown here nor named as a fault', async () => {
  const s = sandbox();
  try {
    const claim = (id, wave_file) => writeFileSync(join(s.paths.claimsDir, id + '.json'), JSON.stringify({ wave: id, run_id: RUN, claims: {}, wave_file }));
    claim('FAR-WAVE-1', join(s.root, 'other', 'units', 'FAR-WAVE-1', 'wave.stratum.yaml'));
    claim('FAR-RUN-WAVE-1', join(s.root, 'other', 'units', 'FAR-RUN-WAVE-1', 'wave.stratum.yaml'));
    const { doc, warnings } = await model(s.paths);
    assert.equal(doc.sources.waves.ok, true, doc.sources.waves.why);
    assert.ok(!JSON.stringify([doc, warnings]).includes('FAR-'), 'nothing of the other project is said');
    assert.ok(effort(doc, DESK), 'the own wave stays');
    claim('OWN-WAVE-1', join(s.paths.opsRoot, 'units', 'OWN-WAVE-1', 'wave.stratum.yaml'));
    assert.match((await model(s.paths)).doc.sources.waves.why, /OWN-WAVE-1/, 'an own wave whose file is gone is still a fault');
  } finally { s.done(); }
});

test('N10: a missing owner queue names itself in sources and the opening, never "nothing waits"', async () => {
  const s = sandbox();
  try {
    unlinkSync(s.paths.ownerQueueFile);
    const { doc, warnings } = await model(s.paths);
    assert.equal(doc.sources.asks.ok, false);
    assert.match(doc.sources.asks.why, /owner queue unreadable/);
    assert.match(doc.opening.text, /could not be read/);
    assert.ok(warnings.some((w) => /WARNING/.test(w)));
  } finally { s.done(); }
});

for (const [how, damage, why] of [
  ['damaged', (f) => writeFileSync(f, '{"records": ['), /decision records unreadable/],
  ['of another shape', (f) => writeFileSync(f, '{}'), /decision records unreadable/],
]) {
  test('A02-F1: a decision record file that is ' + how + ' is said, and the asks read elsewhere stay', async () => {
    const s = sandbox();
    try {
      const base = (await model(s.paths)).doc;
      assert.equal(base.sources.asks.ok, true);
      damage(join(s.paths.targetRoot, '.compose', 'data', 'records.json'));
      const { doc, warnings } = await model(s.paths);
      assert.equal(doc.sources.asks.ok, false);
      assert.match(doc.sources.asks.why, why);
      assert.match(doc.opening.text, /could not be read/);
      assert.ok(doc.waiting.length > 0 && doc.waiting.length < base.waiting.length);
      assert.ok(warnings.some((w) => /WARNING records store unreadable/.test(w)));
    } finally { s.done(); }
  });
}

test('A02-F1: a project that never had a decision file is told apart from one whose file went away', async () => {
  const s = sandbox();
  const rec = join(s.paths.targetRoot, '.compose', 'data', 'records.json');
  const plain = { ...s.paths, ownerQueueFile: join(s.root, 'none.jsonl'), ownerQueueExpected: false };
  try {
    const state = {};
    assert.equal((await model(plain, { state })).doc.sources.asks.ok, true);
    unlinkSync(rec);
    const gone = (await model(plain, { state })).doc;
    assert.equal(gone.sources.asks.ok, false);
    assert.match(gone.sources.asks.why, /missing/);
    const never = (await model(plain, { state: {} })).doc;
    assert.deepEqual(never.sources.asks, { ok: true, absent: true });
    assert.doesNotMatch(never.opening.text, /Nothing waits on you/);
    assert.ok(validate(never), JSON.stringify(validate.errors));
  } finally { s.done(); }
});

test('cache: a second call with no source change reads no file; a changed file is read again', async () => {
  const s = sandbox();
  try {
    const cache = createSourceFileCache();
    const state = {};
    await model(s.paths, { cache, state });
    const first = cache.reads;
    assert.ok(first > 10);
    await model(s.paths, { cache, state });
    assert.equal(cache.reads, first);
    const day = join(s.paths.targetRoot, '.compose', 'data', 'ledger-records', '2026-12-13.jsonl');
    const later = new Date(Date.now() + 5000);
    utimesSync(day, later, later);
    await model(s.paths, { cache, state });
    assert.ok(cache.reads > first);
  } finally { s.done(); }
});

test('resolveCite refuses anything that is not a cite or names another file kind', () => {
  const s = sandbox();
  try {
    assert.equal(resolveCite('../../etc/passwd', s.paths).status, 400);
    assert.equal(resolveCite('verdict:REL-BADGER-2026-12-13/notes.txt:1', s.paths).status, 400);
    assert.equal(resolveCite('verdict:REL-BADGER-2026-12-13/.env:1', s.paths).status, 400);
    assert.equal(resolveCite('ledger:2026-12-13:nope', s.paths).status, 404);
    assert.equal(resolveCite('wave:' + DESK + '#build_envelope', s.paths).line > 0, true);
  } finally { s.done(); }
});

function get(port, path, host = '127.0.0.1:' + port) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
      let body = ''; res.on('data', (c) => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, body: body ? JSON.parse(body) : null }));
    }).on('error', reject);
  });
}

test('routes: GET /api/efforts and /cite, loopback only, absent in remote mode', async () => {
  const express = (await import('express')).default;
  const s = sandbox();
  const app = express();
  assert.equal(attachEffortsRoutes(express(), { remote: true }), false);
  const runs = [];
  const runSummary = async (prompt) => { runs.push(prompt); return { ok: true, data: { efforts: [] }, usage: null }; };
  assert.equal(attachEffortsRoutes(app, { deps: { paths: s.paths, now: () => NOW, warn: () => {}, loadSeats: async () => ({ seats: [] }), runSummary } }), true);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address();
  try {
    const ok = await get(port, '/api/efforts?since=2026-12-13T09:00:00Z');
    assert.equal(ok.status, 200);
    assert.ok(validate(ok.body), JSON.stringify(validate.errors));
    assert.equal(ok.body.since, '2026-12-13T09:00:00Z');
    assert.equal((await get(port, '/api/efforts', 'evil.example:80')).status, 403);
    assert.equal((await get(port, '/api/efforts?since=yesterday')).status, 400);
    const c = await get(port, '/api/efforts/cite?c=' + encodeURIComponent('wave:' + DESK + '#build_envelope'));
    assert.equal(c.status, 200);
    assert.match(c.body.text, /build_envelope/);
    assert.equal((await get(port, '/api/efforts/cite?c=' + encodeURIComponent('../x'))).status, 400);
    // COMP-EFFORT-SUMMARIES-1: the response did not wait on the model; one background pass ran through the injected runner
    assert.ok(ok.body.efforts.filter((e) => e.kind !== 'ask').every((e) => e.summary === 'titles'));
    await new Promise((r) => setImmediate(r));
    await app.locals.effortSummarizerFor(s.paths.targetRoot).idle();
    assert.equal(runs.length, 1);
    const st = await get(port, '/api/efforts/summaries/status');
    assert.equal(st.status, 200);
    assert.equal(st.body.passesToday, 1);
    assert.equal((await get(port, '/api/efforts/summaries/status', 'evil.example:80')).status, 403);
  } finally { await app.locals.effortSummarizerFor(s.paths.targetRoot).idle(); server.close(); s.done(); }
});

// ---- COMP-OVERVIEW-1 (plan section 1): area -> effort -> step, and links between efforts ----------------------------
const feat = (id, parent, depends_on = [], title = id + ' title') => [id, { id, level: 'feature', parent, depends_on, title, status: 'IN_PROGRESS', source: { file: 'ROADMAP.md', line: 1 } }];
/** A synthetic source set: areas A and B, a wave in A, features in both, a stray unit, a conflict and stamps. */
function linkedSrc(over = {}) {
  const features = new Map([
    feat('A-F1-1', 'A', ['B-F2-1']),                 // half of a cycle
    feat('B-F2-1', 'B', ['A-F1-1', 'A-F1-1', 'NOPE-9', 'C-F9-1']), // repeated ref, a missing one, an outside one
    feat('A-F3-1', 'B'),                             // the roadmap says B, the work map says A: a conflict
    feat('C-F9-1', 'U', [], 'Out of scope feature'),
    feat('A-W-U1', 'A'),
  ]);
  return {
    now: NOW, since: null, settings: {}, sources: Object.fromEntries(['ledger', 'waves', 'stratum', 'verdicts', 'asks', 'seats', 'blocks'].map((n) => [n, { ok: true }])), ledger: [], asks: [], parked: [], seats: null,
    blocks: { A: { units: ['A-*'] }, B: { units: ['B-*'] } }, blockNames: { A: 'Area A', B: 'Area B' },
    mapRows: [{ key: 'A', name: 'Area A' }, { key: 'B', name: 'Area B' }, { key: 'E', name: 'Empty area' }],
    waves: [{ id: 'A-WAVE-1', name: 'the A wave', mtimeMs: NOW, claims: null, flow: null, steps: [
      { id: 's1', unit: 'A-W-U1', after: [], title: null }, { id: 's2', unit: 'A-W-U2', after: ['s1'], title: null }] }],
    releases: [],
    units: ['A-F1-1', 'B-F2-1', 'A-F3-1', 'B-LONE-1', 'Z-STRAY-1'].map((id) => ({ id, title: null, verdict: null })),
    roadmap: { features, tasks: [] },
    featureDeps: new Map([['B-F2-1', { deps: ['A-F1-1'], file: 'x', lineNo: 1 }]]),
    stamps: new Map([['A-W-U2', [{ id: 'A-W-U2', blocked_on: 'A-W-U1' }, { id: 'A-W-U2', blocked_on: 'the owner signing the DPA' }]]]),
    unitIds: ['A-F1-1', 'B-F2-1', 'A-F3-1', 'B-LONE-1', 'Z-STRAY-1', 'A-W-U1', 'A-W-U2'],
    ...over,
  };
}
const edgesOf = (doc, kind) => doc.edges.filter((e) => e.kind === kind);

test('areas: work-map areas in order, a healthy empty area, then Unassigned with each reason', () => {
  const doc = buildEfforts(linkedSrc());
  assert.ok(validate(doc), JSON.stringify(validate.errors));
  assert.deepEqual(doc.areas.map((a) => [a.id, a.efforts]), [['A', 2], ['B', 2], ['E', 0], ['unassigned', 2]]);
  assert.equal(doc.areas.find((a) => a.id === 'E').cite, 'map:E');
  assert.equal(effort(doc, 'A-WAVE-1').area, 'A');                       // explicit membership by glob
  assert.equal(effort(doc, 'feature:A-F1-1').area, 'A');                 // recorded feature block
  assert.equal(effort(doc, 'unit:B-LONE-1').area, 'B');                  // mapped unit, no feature: its own effort
  assert.equal(effort(doc, 'unit:B-LONE-1').kind, 'unit');
  const conflict = effort(doc, 'feature:A-F3-1');
  assert.equal(conflict.area, 'unassigned');
  assert.match(conflict.areaWhy, /roadmap places A-F3-1 in block B; the work map places A-F3-1 in block A/);
  assert.match(effort(doc, 'unit:Z-STRAY-1').areaWhy, /no work-map block and no recorded feature/);
  assert.equal(doc.efforts.filter((e) => e.pieces.some((p) => p.today.unit === 'Z-STRAY-1')).length, 1); // shown once
});

test('B-ED: every work item says whether it is linked to a feature, disputed, unlinked on purpose or unknown, with its source', () => {
  const rec = (o) => ({ feature: null, roadmapId: null, unlinked: null, ...o });
  const src = linkedSrc({
    unitRecords: new Map([
      ['A-W-U1', rec({ feature: 'A-F1-1' })],                              // the roadmap knows A-W-U1 itself
      ['A-W-U2', rec({ feature: 'B-F2-1' })],                              // only its own record names a feature
      ['A-F3-1', rec({ roadmapId: 'A-F3-1' })],                            // both say the same
      ['B-LONE-1', rec({ unlinked: 'one-off tidy, owner order' })],
      ['A-F1-1', rec({ unlinked: 'prep job' })],                           // on purpose without one, but the roadmap has it
    ]),
  });
  const doc = buildEfforts(src);
  assert.ok(validate(doc), JSON.stringify(validate.errors));
  const of = (unit) => doc.workLinks.find((l) => l.unit === unit);
  assert.deepEqual(of('A-W-U1'), { unit: 'A-W-U1', state: 'disputed', features: [{ feature: 'A-W-U1', source: 'roadmap' }, { feature: 'A-F1-1', source: 'unit record' }], why: 'the sources name different features' });
  assert.deepEqual(of('A-W-U2'), { unit: 'A-W-U2', state: 'linked', features: [{ feature: 'B-F2-1', source: 'unit record' }] });
  assert.equal(of('A-F3-1').state, 'linked');
  assert.deepEqual(of('B-LONE-1'), { unit: 'B-LONE-1', state: 'unlinked', features: [], why: 'one-off tidy, owner order' });
  assert.equal(of('A-F1-1').state, 'disputed');
  assert.deepEqual(of('Z-STRAY-1'), { unit: 'Z-STRAY-1', state: 'unknown', features: [], why: 'no source names a feature' });
  const blind = buildEfforts(linkedSrc({ roadmap: null })).workLinks.find((l) => l.unit === 'Z-STRAY-1');
  assert.equal(blind.why, 'the roadmap could not be read');
});

test('B-ED: the reason in the record of the unit is read from its folder; a damaged record is said, not dropped', async () => {
  const s = sandbox();
  try {
    const { doc } = await model(s.paths);
    const [one, two] = doc.workLinks.map((l) => l.unit);
    for (const [unit, body] of [[one, JSON.stringify({ no_home: 'prep job' })], [two, '{']]) {
      mkdirSync(join(s.paths.opsRoot, 'units', unit), { recursive: true });
      writeFileSync(join(s.paths.opsRoot, 'units', unit, 'unit.json'), body);
    }
    const again = await model(s.paths);
    const of = (unit) => again.doc.workLinks.find((l) => l.unit === unit);
    assert.deepEqual([of(one).state, of(one).why], ['unlinked', 'prep job']);
    assert.deepEqual([of(two).state, of(two).why], ['unknown', 'the record of the unit could not be read']);
    assert.ok(again.warnings.some((w) => w.includes(two) && w.includes('unit record')));
  } finally { s.done(); }
});

test('areas: an unreadable work map is null, never an empty map; every effort says why it is unplaced', () => {
  const doc = buildEfforts(linkedSrc({ sources: { blocks: { ok: false, why: 'ENOENT' } }, mapRows: null }));
  assert.equal(doc.areas, null);
  assert.ok(doc.efforts.every((e) => e.area === 'unassigned' && e.areaWhy === 'there is no work map file')); // A14 E-14
  const broken = buildEfforts(linkedSrc({ sources: { blocks: { ok: false, why: 'bad json at 3' } }, mapRows: null }));
  assert.ok(broken.efforts.every((e) => e.areaWhy === 'the work map could not be read'));
});

test('a wave or release with units in two areas and no explicit membership is unassigned, both named', () => {
  const src = linkedSrc({ waves: [{ id: 'MIX-WAVE-1', name: 'mixed', mtimeMs: NOW, claims: null, flow: null, steps: [
    { id: 'a', unit: 'A-X-1', after: [], title: null }, { id: 'b', unit: 'B-X-1', after: [], title: null }] }] });
  const e = effort(buildEfforts(src), 'MIX-WAVE-1');
  assert.equal(e.area, 'unassigned');
  assert.equal(e.areaWhy, 'its units sit in blocks A, B');
});

test('links: a linked pair in different areas, prerequisite to dependent, repeated evidence folded, nothing lost', () => {
  const doc = buildEfforts(linkedSrc());
  const dep = edgesOf(doc, 'depends_on').filter((e) => e.to === 'feature:B-F2-1');
  assert.equal(dep.length, 1);                                            // record (twice) + feature.json = one edge
  assert.equal(dep[0].from, 'feature:A-F1-1');
  assert.deepEqual([dep[0].fromArea, dep[0].toArea], ['A', 'B']);
  assert.deepEqual(dep[0].evidence, [{ label: 'roadmap depends_on', cite: 'feature:B-F2-1#depends_on:A-F1-1@roadmap' }, { label: 'feature.json depends_on', cite: 'feature:B-F2-1#depends_on:A-F1-1@feature.json' }]);
  const keys = doc.edges.map((e) => e.from + '>' + e.to + '>' + e.kind);
  assert.equal(new Set(keys).size, keys.length);                         // unique counts
});

test('links: a cycle keeps both edges and invents no order', () => {
  const doc = buildEfforts(linkedSrc());
  const pairs = edgesOf(doc, 'depends_on').map((e) => e.from + '>' + e.to).sort();
  assert.deepEqual(pairs, ['feature:A-F1-1>feature:B-F2-1', 'feature:B-F2-1>feature:A-F1-1']);
});

test('links: a wave keeps its step order and an exact stamp reference; free text stays an explanation', () => {
  const doc = buildEfforts(linkedSrc());
  assert.deepEqual(edgesOf(doc, 'after').map((e) => [e.from, e.to]), [['A-WAVE-1#s1', 'A-WAVE-1#s2']]);
  const w = edgesOf(doc, 'waits_on');
  assert.deepEqual(w.map((e) => [e.from, e.to, e.evidence[0].cite]), [['A-WAVE-1#s1', 'A-WAVE-1#s2', 'stamp:A-W-U2']]);
  const s2 = effort(doc, 'A-WAVE-1').pieces.find((p) => p.id === 'A-WAVE-1#s2');
  assert.deepEqual(s2.waits, [{ text: 'the owner signing the DPA', source: 'stamp blocked_on', cite: 'stamp:A-W-U2' }]);
  assert.ok(!doc.edges.some((e) => /DPA/.test(e.from + e.to)));
});

test('links: missing, outside and ambiguous references are named, never drawn and never guessed', () => {
  const src = linkedSrc();
  src.roadmap.tasks = [{ id: 'T-1', level: 'task', parent: 'A-F1-1', units: ['A-DUP-1'] }, { id: 'T-2', level: 'task', parent: 'B-F2-1', units: ['A-DUP-1'] }];
  src.units.push({ id: 'A-DUP-1', title: null, verdict: null });
  const doc = buildEfforts(src);
  const of = (ref) => doc.links.filter((l) => l.ref === ref);
  assert.deepEqual(of('NOPE-9').map((l) => [l.from, l.reason]), [['feature:B-F2-1', 'missing']]);
  assert.deepEqual(of('C-F9-1').map((l) => [l.reason, l.title, l.status]), [['outside', 'Out of scope feature', 'IN_PROGRESS']]);
  const dup = effort(doc, 'unit:A-DUP-1');                                // recorded under two features: not picked
  assert.equal(dup.area, 'unassigned');
  assert.match(dup.areaWhy, /more than one feature: A-F1-1, B-F2-1/);
  assert.ok(validate(doc), JSON.stringify(validate.errors));
});

test('sources: roadmap records, feature.json lists and lane stamps are read, and their cites resolve', async () => {
  const s = sandbox();
  try {
    const recordsFile = join(s.root, 'target', '.compose', 'data', 'roadmap-records.json');
    writeFileSync(join(s.root, 'target', 'ROADMAP.md'), '# Roadmap\n\n### COMP-ROADMAP-SM-MIRROR-1 — mirror\n');
    writeFileSync(recordsFile, JSON.stringify({ records: [{ id: 'COMP-ROADMAP-SM-MIRROR-1', level: 'feature', parent: '5', depends_on: ['COMP-PREPUSH-TOUCHED-TESTS-1'], title: 'Mirror', status: 'PLANNED', source: { file: 'ROADMAP.md', line: 3 } },
      { id: 'COMP-PREPUSH-TOUCHED-TESTS-1', level: 'feature', parent: '5', depends_on: [], title: 'Prepush', status: 'PLANNED', source: { file: '../outside.md', line: 1 } }] }));
    const featuresDir = join(s.root, 'target', 'features');
    const fdir = join(featuresDir, 'COMP-PREPUSH-TOUCHED-TESTS-1');
    mkdirSync(fdir, { recursive: true });
    writeFileSync(join(fdir, 'feature.json'), '{\n  "code": "COMP-PREPUSH-TOUCHED-TESTS-1",\n  "depends_on": ["COMP-ROADMAP-SM-MIRROR-1"]\n}\n');
    mkdirSync(join(s.paths.opsRoot, 'queues'), { recursive: true });
    writeFileSync(join(s.paths.opsRoot, 'queues', 'lead-units.json'), '{\n  "units": {\n    "COMP-ROADMAP-SM-MIRROR-1": {\n      "blocked_on": "waits on the owner"\n    }\n  }\n}\n');
    const paths = { ...s.paths, recordsFile, recordsRoot: join(s.root, 'target'), featuresDir };
    const { doc } = await model(paths);
    assert.ok(validate(doc), JSON.stringify(validate.errors));
    assert.equal(doc.sources.roadmap.ok, true);
    assert.equal(doc.sources.stamps.ok, true);
    const pair = edgesOf(doc, 'depends_on').map((e) => e.from + '>' + e.to + ':' + e.evidence.map((x) => x.label).join('+')).sort();
    assert.deepEqual(pair, ['feature:COMP-PREPUSH-TOUCHED-TESTS-1>feature:COMP-ROADMAP-SM-MIRROR-1:roadmap depends_on',
      'feature:COMP-ROADMAP-SM-MIRROR-1>feature:COMP-PREPUSH-TOUCHED-TESTS-1:feature.json depends_on']);
    const mirror = effort(doc, 'feature:COMP-ROADMAP-SM-MIRROR-1');
    assert.deepEqual(mirror.pieces[0].waits, [{ text: 'waits on the owner', source: 'stamp blocked_on', cite: 'stamp:COMP-ROADMAP-SM-MIRROR-1' }]);
    // cites: the record's roadmap line; a record whose source leaves the workspace falls back to its feature.json line
    const r1 = resolveCite('feature:COMP-ROADMAP-SM-MIRROR-1', paths);
    assert.deepEqual([r1.line, r1.text], [3, '### COMP-ROADMAP-SM-MIRROR-1 — mirror']);
    const r2 = resolveCite('feature:COMP-PREPUSH-TOUCHED-TESTS-1', paths);
    assert.deepEqual([r2.path, r2.line], [join(fdir, 'feature.json'), 2]);
    const r2d = resolveCite('feature:COMP-PREPUSH-TOUCHED-TESTS-1#depends_on:COMP-ROADMAP-SM-MIRROR-1@feature.json', paths);
    assert.deepEqual([r2d.path, r2d.line, r2d.provenance], [join(fdir, 'feature.json'), 3, 'feature.json depends_on']);
    const r3 = resolveCite('stamp:COMP-ROADMAP-SM-MIRROR-1', paths);
    assert.equal(r3.line, 3);
    assert.equal(resolveCite('stamp:NOPE-1', paths).status, 404);
    assert.equal(resolveCite('feature:../etc', paths).status, 400);
  } finally { s.done(); }
});

// COMP-OVERVIEW-1 fix r2 (Astra Q1): a dependency cite resolves by exact feature and relationship, checked against
// the source as it is now; a shifted source still finds the right line; drift gives a named fallback or "unavailable".
test('cites: a dependency is found by feature and relationship when the source shifts, and drift is never a wrong line', async () => {
  const s = sandbox();
  try {
    const root = join(s.root, 'target');
    const recordsFile = join(root, '.compose', 'data', 'roadmap-records.json');
    const featuresDir = join(root, 'features');
    const section = (id, deps) => ['### ' + id + ' — ' + id + ' title', '**Status:** PLANNED', '**Depends On:** ' + deps, '', 'Body text.', '', '---', ''];
    const roadmap = (pad) => ['# Roadmap', ...Array(pad).fill('filler line'), ...section('PACK-1', 'none'), ...section('PACK-10', 'PACK-1'),
      '### SUB-1 — a pack tile and a pack page on the Hub', 'PACK-1 is mentioned here but not as a dependency', '', ...section('SUBTYPES-1', 'PACK-1 (`units/PACK-1/`)')].join('\n');
    writeFileSync(join(root, 'ROADMAP.md'), roadmap(0));
    const at = (id) => roadmap(0).split('\n').findIndex((l) => l.startsWith('### ' + id + ' ')) + 1;
    // the record stores the line as it was at build time; the file then shifts by 31 lines
    writeFileSync(recordsFile, JSON.stringify({ records: [
      { id: 'SUBTYPES-1', level: 'feature', parent: '5', depends_on: ['PACK-1'], title: 'Subtypes', status: 'PLANNED', source: { file: 'ROADMAP.md', line: at('SUBTYPES-1') } },
      { id: 'PACK-1', level: 'feature', parent: '5', depends_on: [], title: 'Pack', status: 'PLANNED', source: { file: 'ROADMAP.md', line: at('PACK-1') } }] }));
    mkdirSync(join(featuresDir, 'SUBTYPES-1'), { recursive: true });
    writeFileSync(join(featuresDir, 'SUBTYPES-1', 'feature.json'), JSON.stringify({ code: 'SUBTYPES-1', depends_on: ['PACK-1', 'PACK-SHAPE-1'],
      links: [{ kind: 'related', to_code: 'PACK-10' }, { kind: 'depends_on', to_code: 'PACK-10' }] }, null, 2) + '\n');
    writeFileSync(join(root, 'ROADMAP.md'), roadmap(31));
    const shifted = roadmap(31).split('\n');
    const paths = { ...s.paths, recordsFile, recordsRoot: root, featuresDir };
    const r = resolveCite('feature:SUBTYPES-1#depends_on:PACK-1@roadmap', paths);
    assert.equal(r.line, shifted.findIndex((l) => l.startsWith('**Depends On:** PACK-1 (')) + 1);
    assert.equal(shifted[r.line - 1], r.text);
    assert.match(r.text, /^\*\*Depends On:\*\* PACK-1 /);
    assert.equal(r.provenance, 'roadmap depends_on');
    assert.match(r.note, /record says line \d+; the text is now at line \d+/);
    // the heading cite also follows the shift, by exact id: SUB-1 and PACK-10 never stand in for SUBTYPES-1 or PACK-1
    const h = resolveCite('feature:SUBTYPES-1', paths);
    assert.equal(h.text, '### SUBTYPES-1 — SUBTYPES-1 title');
    assert.equal(resolveCite('feature:PACK-1', paths).text, '### PACK-1 — PACK-1 title');
    // the links[] shape, with its provenance; the related link to the same code is not taken for it
    const l = resolveCite('feature:SUBTYPES-1#depends_on:PACK-10@links', paths);
    assert.equal(l.provenance, 'feature.json links depends_on');
    assert.match(l.text, /"kind": "depends_on"/);
    // the roadmap text stops naming PACK-1: the feature.json still states it, so it is shown from there, said so
    writeFileSync(join(root, 'ROADMAP.md'), roadmap(31).replace('**Depends On:** PACK-1 (`units/PACK-1/`)', '**Depends On:** none'));
    const f = resolveCite('feature:SUBTYPES-1#depends_on:PACK-1@roadmap', paths);
    assert.equal(f.provenance, 'feature.json depends_on');
    assert.match(f.note, /no longer names PACK-1 under Depends On/);
    assert.match(f.text, /"PACK-1"/);
    // no source states it any more: explicit unavailable, no line
    const u = resolveCite('feature:SUBTYPES-1#depends_on:GONE-1@roadmap', paths);
    assert.deepEqual([u.status, u.unavailable, u.line], [404, true, undefined]);
    assert.match(u.error, /^unavailable: no source states that SUBTYPES-1 depends on GONE-1/);
    // the model reads both feature.json shapes, each with its provenance in the cite
    const deps = (await import('../lib/efforts-links-sources.js')).readFeatureDepends(createSourceFileCache(), featuresDir, ['SUBTYPES-1']).get('SUBTYPES-1');
    assert.deepEqual([deps.deps, deps.linkDeps], [['PACK-1', 'PACK-SHAPE-1'], ['PACK-10']]);
  } finally { s.done(); }
});

test('seats: retired only when the reader says so, uncertain when it says something else, windows labelled', async () => {
  const s = sandbox();
  try {
    const seats = [{ id: 'max', label: 'Claude Max', status: 'missing', retired: true, retire_state: 'retired', five_h: { used_pct: 0 }, seven_d: null },
      { id: 'seat2', label: 'seat2', status: 'ok', retired: false, retire_state: 'retiring', five_h: { used_pct: 10, resets_at: '2026-12-14T05:00:00Z' }, seven_d: { used_pct: 50 } },
      { id: 'seat3', label: 'seat3', status: 'stale', five_h: { used_pct: 20 }, seven_d: { used_pct: 30 } },
      { id: 'seat4', label: 'seat4', status: 'ok', retired: false, retire_state: '', five_h: { used_pct: 5 }, seven_d: { used_pct: 95 } }];
    const { doc } = await model(s.paths, { loadSeats: async () => ({ seats }) });
    assert.ok(validate(doc), JSON.stringify(validate.errors));
    const by = Object.fromEntries(doc.seats.bars.map((b) => [b.id, b]));
    assert.equal(by.max.status, 'retired');
    assert.deepEqual([by.seat2.status, by.seat2.statusWhy], ['uncertain', 'the usage reader says retire state retiring']);
    assert.deepEqual([by.seat3.status, by.seat3.statusWhy], ['uncertain', 'the usage reader says stale']);
    assert.equal(by.seat4.status, 'active');
    assert.deepEqual(by.seat2.fiveH, { left: 90, resetsAt: '2026-12-14T05:00:00Z' });
    assert.deepEqual(by.seat4.sevenD, { left: 5, resetsAt: null });
    assert.match(doc.seats.line, /seat4 5h 95% left, 7d 5% left/);
    assert.match(doc.seats.line, /Retired: Claude Max$/);
  } finally { s.done(); }
});

// ---- COMP-OVERVIEW-3: a wave listed in a block's `waves` shows in that block ----------------------------------------
const waveOf = (id, unit = null) => ({ id, name: id, mtimeMs: NOW, claims: null, flow: null, steps: unit ? [{ id: 's', unit, after: [], title: null }] : [] });
const listed = (blocks, waves, over = {}) => linkedSrc({ blocks, waves, ...over });
const areaOf = (src, id) => { const e = effort(buildEfforts({ ...src, warn: () => {} }), id); return [e.area, e.areaWhy]; };

test('a listed wave with no matching pattern and no placed units goes to its block', () => {
  const src = listed({ A: { units: ['A-*'] }, B: { units: ['B-*'], waves: ['LISTED-WAVE-1'] } }, [waveOf('LISTED-WAVE-1')]);
  assert.deepEqual(areaOf(src, 'LISTED-WAVE-1'), ['B', undefined]);
});

test('a listed wave beats a wildcard pattern in another block', () => {
  const src = listed({ A: { units: ['A-*'] }, B: { units: ['B-*'], waves: ['A-WAVE-1'] } }, [waveOf('A-WAVE-1')]);
  assert.deepEqual(areaOf(src, 'A-WAVE-1'), ['B', undefined]);
});

test('a wave listed in two blocks, or listed in one and an exact unit entry in another, is unassigned naming both', () => {
  const two = listed({ A: { units: [], waves: ['X-WAVE-1'] }, B: { units: [], waves: ['X-WAVE-1'] } }, [waveOf('X-WAVE-1')]);
  const [a1, w1] = areaOf(two, 'X-WAVE-1');
  assert.equal(a1, 'unassigned'); assert.match(w1, /X-WAVE-1/); assert.match(w1, /A/); assert.match(w1, /B/);
  const exact = listed({ A: { units: [], waves: ['X-WAVE-1'] }, B: { units: ['X-WAVE-1'] } }, [waveOf('X-WAVE-1')]);
  const [a2, w2] = areaOf(exact, 'X-WAVE-1');
  assert.equal(a2, 'unassigned'); assert.match(w2, /blocks A, B/);
  // an exact entry in the SAME block agrees; a wildcard elsewhere does not conflict
  const same = listed({ A: { units: ['X-WAVE-1'], waves: ['X-WAVE-1'] }, B: { units: ['X-*'] } }, [waveOf('X-WAVE-1')]);
  assert.deepEqual(areaOf(same, 'X-WAVE-1'), ['A', undefined]);
});

test('a wave listed in a block with no work-map row is unassigned and says so', () => {
  const src = listed({ A: { units: ['A-*'] }, Q: { units: [], waves: ['Q-WAVE-1'] } }, [waveOf('Q-WAVE-1')]);
  const [a, why] = areaOf(src, 'Q-WAVE-1');
  assert.equal(a, 'unassigned'); assert.match(why, /block Q.*no work-map row/);
});

test('an unlisted wave keeps its pattern, inherited and mixed-area results', () => {
  const blocks = { A: { units: ['A-*'], waves: ['OTHER-WAVE-1'] }, B: { units: ['B-*'] } };
  const src = listed(blocks, [waveOf('A-WAVE-1'), waveOf('NONE-WAVE-1', 'B-X-1'), waveOf('MIX-WAVE-1', 'A-X-1'), waveOf('LOST-WAVE-1')]);
  src.waves[3].steps = [];
  assert.deepEqual(areaOf(src, 'A-WAVE-1'), ['A', undefined]);
  assert.deepEqual(areaOf(src, 'NONE-WAVE-1'), ['B', undefined]);
  const mixed = listed(blocks, [{ ...waveOf('MIX-WAVE-1'), steps: [{ id: 'a', unit: 'A-X-1', after: [], title: null }, { id: 'b', unit: 'B-X-1', after: [], title: null }] }]);
  assert.equal(areaOf(mixed, 'MIX-WAVE-1')[1], 'its units sit in blocks A, B');
  assert.match(areaOf(src, 'LOST-WAVE-1')[1], /no work-map block names LOST-WAVE-1/);
});

test('waves absent or malformed never throws; malformed warns naming the block', () => {
  const warns = [];
  const absent = listed({ A: { units: ['A-*'] } }, [waveOf('A-WAVE-1')]);
  assert.doesNotThrow(() => buildEfforts({ ...absent, warn: (w) => warns.push(w) }));
  assert.equal(warns.length, 0);
  for (const bad of ['LISTED-WAVE-1', { x: 1 }, 7, null]) {
    const w = [];
    const src = listed({ A: { units: ['A-*'] }, B: { units: ['B-*'], waves: bad } }, [waveOf('LISTED-WAVE-1')]);
    const doc = buildEfforts({ ...src, warn: (m) => w.push(m) });
    assert.equal(effort(doc, 'LISTED-WAVE-1').area, 'unassigned');
    assert.ok(w.some((m) => /block B/.test(m) && /waves/.test(m)), JSON.stringify(bad) + ' -> ' + JSON.stringify(w));
  }
});

test('a release whose id appears in a waves list is unaffected', () => {
  const src = listed({ A: { units: ['A-*'] }, B: { units: ['B-*'], waves: ['REL-X-1'] } }, [waveOf('A-WAVE-1')],
    { releases: [{ id: 'REL-X-1', subIds: [], reports: [{ unit: 'A-U-1', file: 'report.md', lineNo: 1, mtimeMs: NOW, line: 'VERDICT: RELEASED 1.0.0 core=abcdef1' }] }] });
  const rel = buildEfforts({ ...src, warn: () => {} }).efforts.find((e) => e.id === 'REL-X-1');
  assert.equal(rel.area, 'unassigned');
});

test('window samples survive the efforts schema independently from the summary time', async () => {
  const s = sandbox();
  try {
    const { seatRows } = await import('../server/usage-routes.js');
    const generated_at = 1793438788;
    const seats = seatRows({
      generated_at,
      accounts: [
        { id: 'a', status: 'ok', windows: {
          '5h': { source_age_s: 1201, used_pct: 70, old: true, status: 'stale', source: 'poll',
            stream: { used_pct: 95, reading_ts: generated_at-4, source: '/private/test_job.log' } },
          '7d': { source_age_s: -2, used_pct: 0, idle: true },
        } },
        { id: 'b', windows: { '5h': 'down', '7d': { resets_at: 1e20, source_age_s: null } } },
      ],
    });
    const { doc } = await model(s.paths, { loadSeats: async () => ({ seats }) });
    assert.ok(validate(doc), JSON.stringify(validate.errors));
    const [a, b] = doc.seats.bars;
    assert.equal(a.fiveH.observedAt, new Date((generated_at - 1201) * 1000).toISOString());
    assert.equal(a.fiveH.old, true);
    assert.equal(a.fiveH.source, 'poll');
    assert.equal(a.fiveH.stream.disagrees, true);
    assert.equal(a.fiveH.stream.left, 5);
    assert.equal(a.fiveH.stream.source, 'job-stream');
    assert.ok(!JSON.stringify(seats).includes('/private/'));
    assert.equal(a.fiveH.issue, 'stale');
    assert.equal(a.sevenD.observedAt, new Date((generated_at + 2) * 1000).toISOString());
    assert.equal(a.sevenD.issue, 'clock skew');
    assert.equal(a.sevenD.idle, true);
    assert.equal(b.fiveH.left, null);
    assert.equal(b.sevenD.resetsAt, null);
    assert.equal(b.sevenD.observedAt, null);
  } finally { s.done(); }
});

test('local Overview follows project records and never masks a configured operations outage', async (t) => {
  const express = (await import('express')).default;
  const home = mkdtempSync(join(tmpdir(), 'efforts-local-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home };
  const paths = { opsRoot: join(home, 'ops'), targetRoot: home, stratumRoot: join(home, 'flows'),
    claimsDir: join(home, 'claims'), ownerQueueFile: join(home, 'owner.jsonl'), recordsFile: join(home, 'records.json') };
  const app = express();
  attachEffortsRoutes(app, { env, deps: { paths, warn: () => {}, loadSeats: async () => ({ seats: [] }) } });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(resolve => server.once('listening', resolve));
  const read = async () => {
    const { body, status } = await get(server.address().port, '/api/efforts');
    assert.equal(status, 200, JSON.stringify(body));
    assert.ok(validate(body), JSON.stringify(validate.errors));
    return body;
  };
  assert.deepEqual((await read()).projectWork, { items: [], skipped: 0 });
  const dir = join(home, 'docs/features/AUTH-1');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'feature.json');
  writeFileSync(join(dir, 'design.md'), 'Early design');
  assert.deepEqual((await read()).projectWork, { items: [], skipped: 0 });
  writeFileSync(file, '{}');
  assert.deepEqual((await read()).projectWork, { items: [], skipped: 1, unread: ['AUTH-1'] });
  for (const status of ['PLANNED', 'IN_PROGRESS']) {
    writeFileSync(file, JSON.stringify({ code: 'AUTH-1', description: 'Passkeys', status }));
    const doc = await read();
    assert.deepEqual(doc.projectWork, { items: [{ id: 'AUTH-1', title: 'Passkeys', status }], skipped: 0 });
    assert.equal(doc.efforts.length, 0);
  }
  // A16 E-19: a doubled row is named, it is not a row that could not be read.
  const row = '| 1 | AUTH-1 | Passkeys | PLANNED |\n';
  writeFileSync(join(home, 'ROADMAP.md'), '# Roadmap\n\n## Phase 1\n\n| # | Feature | Item | Status |\n|---|---|---|---|\n' + row + row);
  mkdirSync(join(home, '.compose'), { recursive: true });
  writeFileSync(join(home, '.compose/compose.json'), JSON.stringify({ paths: { roadmap: 'ROADMAP.md' } }));
  const twice = (await read()).projectWork;
  assert.deepEqual([twice.doubled, twice.skipped, twice.items.length], [['AUTH-1'], 0, 1]);
  // C9-G12-8: a save stopped between the record and the roadmap is told, with both statuses.
  assert.deepEqual(twice.stale, [{ code: 'AUTH-1', row: 'PLANNED', record: 'IN_PROGRESS' }]);
  assert.equal(twice.rowIssues, undefined, 'the duplicate was already identified by doubled');
  const repeated = readFileSync(join(home, 'ROADMAP.md'), 'utf8');
  const conflictText = '### AUTH-1 — Authenticator\n**Status:** IN_PROGRESS\n\n' + repeated.slice(0, -row.length);
  writeFileSync(join(home, 'ROADMAP.md'), conflictText);
  const written = (await read()).projectWork;
  assert.deepEqual(written.rowIssues, [{ code: 'AUTH-1', reason: 'conflict', statuses: ['IN_PROGRESS', 'PLANNED'], record: 'IN_PROGRESS' }]);
  assert.equal(written.items.find(item => item.id === 'AUTH-1').status, 'IN_PROGRESS');
  assert.equal(written.doubled, undefined);
  assert.equal(written.tableConflicts, undefined);
  assert.equal(readFileSync(join(home, 'ROADMAP.md'), 'utf8'), conflictText);
  writeFileSync(join(home, 'ROADMAP.md'), repeated);
  const original = readFileSync(file, 'utf8');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(original), items: [
    { description: 'Passkeys', status: 'PLANNED' }, { description: 'Passkeys', status: 'PLANNED' },
  ] }));
  const grouped = (await read()).projectWork;
  assert.deepEqual(grouped, { items: [{ id: 'AUTH-1', title: 'Passkeys', status: 'IN_PROGRESS' }], skipped: 0 });
  const table = readFileSync(join(home, 'ROADMAP.md'), 'utf8');
  // A heading and a generated row are two views of the same item.
  writeFileSync(join(home, 'ROADMAP.md'),
    '### AUTH-1 — Authenticator\n**Status:** PLANNED\n\n### RD-90 A thought of mine\n\n' + table);
  const mixed = (await read()).projectWork;
  assert.deepEqual(mixed.items.map(({ id, status }) => [id, status]), [['AUTH-1', 'IN_PROGRESS']]);
  assert.deepEqual(mixed.rowIssues, [{ code: 'AUTH-1', reason: 'heading', row: 'PLANNED', record: 'IN_PROGRESS' }]);
  assert.deepEqual(mixed.missingStatus, ['RD-90']);
  assert.equal(mixed.skipped, 1);
  assert.equal(mixed.unread, undefined);
  assert.equal(mixed.doubled, undefined);
  writeFileSync(join(home, 'ROADMAP.md'),
    '### AA-1 — Export\n**Status:** COMPLETE\n\n' + table.slice(0, -row.length)
    + '| 2 | AA-1 | Overview | PLANNED |\n');
  const conflict = (await read()).projectWork;
  assert.equal(conflict.items.find(item => item.id === 'AA-1').status, 'COMPLETE');
  assert.deepEqual(conflict.tableConflicts, [{ code: 'AA-1', heading: 'COMPLETE', table: 'PLANNED' }]);
  const beforeCorruption = readFileSync(file, 'utf8');
  writeFileSync(file, '{broken');
  const damaged = (await read()).projectWork;
  assert.deepEqual(damaged.unread, ['AUTH-1']);
  assert.equal(damaged.skipped, 1);
  assert.equal(damaged.items.find(item => item.id === 'AUTH-1').status, 'UNKNOWN');
  writeFileSync(file, beforeCorruption);
  writeFileSync(join(home, 'ROADMAP.md'), table + row);
  assert.deepEqual((await read()).projectWork.doubled, ['AUTH-1']);
  writeFileSync(join(home, 'ROADMAP.md'), table.replace('PLANNED', 'BLOCKED'));
  assert.deepEqual((await read()).projectWork.rowIssues, [{ code: 'AUTH-1', reason: 'items' }]);
  writeFileSync(file, original);
  writeFileSync(join(home, 'ROADMAP.md'), table.slice(0, -row.length).replace('PLANNED', 'soon'));
  assert.deepEqual((await read()).projectWork.rowIssues, [{ code: 'AUTH-1', row: 'SOON', record: 'IN_PROGRESS', reason: 'invalid' }]);
  writeFileSync(join(home, 'ROADMAP.md'), table);
  // C5-A16-E-21: a record that is cut off is one entry, by name, also beside a roadmap file.
  mkdirSync(join(home, 'docs/features/AUTH-2'), { recursive: true });
  writeFileSync(join(home, 'docs/features/AUTH-2/feature.json'), JSON.stringify({ code: 'AUTH-2', description: 'Passcodes', status: 'PLANNED' }));
  const missing = (await read()).projectWork;
  assert.deepEqual(missing.stale, twice.stale);
  assert.deepEqual(missing.rowIssues, [{ code: 'AUTH-2', reason: 'missing', count: 0, expected: 1 }]);
  writeFileSync(join(home, 'docs/features/AUTH-2/feature.json'), '{"code":"AUTH-2","status":"PLA');
  const cutOff = (await read()).projectWork;
  assert.deepEqual([cutOff.skipped, cutOff.unread], [1, ['AUTH-2']]);
  rmSync(join(home, 'docs/features/AUTH-2'), { recursive: true });
  unlinkSync(join(home, 'ROADMAP.md'));
  const config = join(home, '.compose/compose.json');
  writeFileSync(config, JSON.stringify({ paths: { features: '../external' } }));
  writeFileSync(paths.ownerQueueFile, JSON.stringify({ id: 'open-one', text: 'Review the plan?', by: 'owner', ts: NOW / 1000, status: 'open' }) + '\n');
  const partial = await read();
  assert.equal(partial.waiting.length, 1);
  assert.match(partial.projectWork.unavailable, /outside this workspace/);
  unlinkSync(config);
  assert.equal((await read()).projectWork.items[0].id, 'AUTH-1');
  // One listed product without its folder hides nothing of the others, and is no damaged record.
  const portfolio = join(home, '.compose/roadmap-portfolio.json');
  writeFileSync(portfolio, JSON.stringify({ version: 1, products: [{ id: 'one', name: 'One', root: '.' }, { id: 'gone', name: 'Gone', root: 'gone' }] }));
  writeFileSync(file, JSON.stringify({ code: 'AUTH-1', description: 'Passkeys', level: 'feature', status: 'PLANNED', links: [] }));
  const half = (await read()).projectWork;
  assert.deepEqual([half.items.map(one => one.title), half.absent, half.skipped, half.unread, half.unavailable], [['Passkeys'], ['Gone'], 0, undefined, undefined]);
  writeFileSync(portfolio, '{ broken');
  assert.match((await read()).projectWork.unavailable, /Check the roadmap files/, 'any other fault still stops the reading');
  unlinkSync(portfolio);
  env.COMPOSE_EFFORTS_OPS_ROOT = paths.opsRoot;
  const configured = await read();
  assert.equal(configured.projectWork, undefined);
  assert.equal(configured.sources.ledger.ok, false);
  // A06-N3: with an operations folder that is there, a file it does not have yet is not one that cannot be read.
  mkdirSync(join(paths.opsRoot, 'queues'), { recursive: true });
  const young = (await read()).sources;
  assert.deepEqual(['ledger', 'waves', 'verdicts', 'blocks', 'roadmap', 'stamps'].filter((name) => !young[name].ok).map((name) => name + ': ' + young[name].why), []);
  mkdirSync(join(paths.opsRoot, 'units'));
  mkdirSync(join(paths.opsRoot, 'status'));
  const map = join(paths.opsRoot, 'status', 'work-map.md');
  mkdirSync(map);
  assert.equal((await read()).sources.blocks.ok, false, 'one that is there and cannot be read is a fault');
  rmSync(map, { recursive: true });
  assert.equal((await read()).sources.blocks.ok, false, 'and so is one that went away');
});

test('A06 F7: with the records of the work unread the opening says unknown, never that nothing moves', async () => {
  const s = sandbox();
  try {
    rmSync(join(s.paths.targetRoot, '.compose', 'data', 'ledger-records'), { recursive: true });
    rmSync(join(s.paths.opsRoot, 'units'), { recursive: true });
    const { doc } = await model(s.paths);
    assert.equal(doc.sources.ledger.ok, false);
    assert.equal(doc.sources.waves.ok, false);
    assert.match(doc.opening.text, /What is moving is unknown \(could not read: ledger, waves, verdicts\)\./);
    assert.doesNotMatch(doc.opening.text, /Nothing is moving/);
  } finally { s.done(); }
});

test('quota retains the reported provider and never infers one from a seat name', async () => {
  const s = sandbox();
  try {
    const seats = [{ label: 'one', vendor: 'claude' }, { label: 'two', vendor: 'codex' }, { label: 'Claude' }];
    const { doc } = await model(s.paths, { loadSeats: async () => ({ seats }) });
    assert.ok(validate(doc), JSON.stringify(validate.errors));
    assert.deepEqual(doc.seats.bars.map(row => row.vendor), ['claude', 'codex', undefined]);
  } finally { s.done(); }
});
