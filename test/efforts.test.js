/**
 * efforts.test.js — COMP-EFFORTS-MODEL-1: the efforts model and its routes, on fixtures copied from today's real files
 * (test/fixtures/efforts/, each file says where it came from). Every test works in an mkdtemp copy; nothing reads or
 * writes a live store, spawns a process or opens a network port other than a loopback listener on port 0.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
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
const DESK = 'DESK-CARD-TYPES-WAVE-1';
const BOARDS = 'ENSEMBLE-BOARDS-WAVE-1';
const REL = 'REL-BUNDLE-2026-12-13';
const schema = JSON.parse(readFileSync(join(HERE, '..', 'contracts', 'efforts.schema.json'), 'utf8'));
const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'efforts-'));
  cpSync(FIX, root, { recursive: true });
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
    assert.deepEqual(doc.seats, { line: 'Room left: seat1 30', bars: [{ name: 'seat1', room: 30 }] });
  } finally { s.done(); }
});

test('rule 1: a wave with a claims record is one effort, its steps in file order, states from the Stratum run', async () => {
  const s = sandbox();
  try {
    const { doc } = await model(s.paths);
    const e = effort(doc, DESK);
    assert.equal(e.kind, 'wave');
    assert.equal(e.name, 'the desk card types, on one shared card envelope');
    const steps = YAML.parse(readFileSync(join(FIX, 'ops', 'units', DESK, 'wave.stratum.yaml'), 'utf8')).flows.wave.steps.map((x) => DESK + '#' + x.id);
    assert.deepEqual(e.pieces.map((p) => p.id), steps);
    const st = Object.fromEntries(e.pieces.map((p) => [p.id.split('#')[1], p.state]));
    assert.equal(st.build_envelope, 'done');      // succeeded
    assert.equal(st.build_your_list, 'done');     // succeeded
    assert.equal(st.build_look_at_this, 'next');  // ready, no claim
    assert.equal(st.build_try_it, 'wait');        // pending
    assert.equal(e.pieces[0].today.unit, 'DESK-CARD-ENVELOPE-1');
    assert.match(e.pieces[0].line.text, /done at fa256262aa8e/);
    assert.equal(e.vis.kind, 'steps');
    assert.equal(e.vis.total, steps.length);
  } finally { s.done(); }
});

test('rule 1: a recent wave file named in the ledger with no Stratum run says so in words', async () => {
  const s = sandbox();
  try {
    const { doc } = await model(s.paths);
    const e = effort(doc, BOARDS);
    assert.equal(e.state, 'next');
    assert.ok(e.pieces.some((p) => /no Stratum run yet/.test(p.line.text)));
  } finally { s.done(); }
});

test('rule 2: a release effort takes repo=value pairs from its VERDICT lines, the newer report winning per repo', async () => {
  const s = sandbox();
  try {
    let { doc } = await model(s.paths);
    let e = effort(doc, REL);
    assert.equal(e.kind, 'release');
    assert.equal(e.name, 'Release 2.0.28');
    assert.equal(e.vis.kind, 'chain');
    const core = e.pieces.find((p) => p.name === 'core');
    assert.equal(core.state, 'done');
    assert.match(core.line.text, /core: shipped at 19db7d063a19/);
    assert.equal(e.pieces.find((p) => p.name === 'pypi').state, 'done');
    const r = resolveCite(core.line.cites[0], s.paths);
    assert.match(r.text, /^VERDICT: RELEASED core=19db7d063a19/);
    // Without the later ship report, the earlier VERDICT holds core: the effort is held and the opening names it.
    unlinkSync(join(s.paths.opsRoot, 'units', REL, 'report-core-ship.md'));
    ({ doc } = await model(s.paths));
    e = effort(doc, REL);
    assert.equal(e.state, 'held');
    assert.match(e.pieces.find((p) => p.name === 'core').line.text, /core: held, H1 whole rule retires on partial amendment/);
    assert.equal(e.name, 'one bundled release of what landed today (core + PyPI, service + common, web, Maya)'); // no version in the older VERDICT: the brief title
    assert.ok(doc.opening.text.includes(e.name + ' is held'), doc.opening.text);
    assert.ok(!doc.opening.text.includes('..'), doc.opening.text);
  } finally { s.done(); }
});

test('releasePairs keeps repo pairs only: a sha, held:<why>, and yes/no for publish keys', () => {
  assert.deepEqual(releasePairs('VERDICT: LOCAL-PATH steps=929 pass=929 core=19db7d063a19 pypi=no retry_fix=in').map((p) => [p.repo, p.state]), [['core', 'done'], ['pypi', 'wait']]);
});

test('rule 3: other active units group under their work-map block, named from work-map.md', async () => {
  const s = sandbox();
  try {
    const { doc } = await model(s.paths);
    const compose = effort(doc, 'block:5');
    assert.equal(compose.name, 'Compose');
    assert.deepEqual(compose.pieces.map((p) => p.id).sort(), ['COMP-PREPUSH-TOUCHED-TESTS-1', 'COMP-ROADMAP-SM-MIRROR-1']);
    assert.equal(effort(doc, 'block:4').name, 'Maya joining Meet calls');
    // units already in a wave are not repeated in a block
    assert.ok(!doc.efforts.some((e) => e.kind === 'block' && e.pieces.some((p) => p.id === 'DESK-CARD-ENVELOPE-1')));
  } finally { s.done(); }
});

test('rule 4 and the asks: an open ask naming an effort makes it "you" and draws an edge; an unattached ask is its own effort', async () => {
  const s = sandbox();
  try {
    const { doc } = await model(s.paths);
    assert.equal(effort(doc, DESK).state, 'you');
    assert.ok(doc.edges.some((g) => g.from === 'ask:desk-card-order-fixture' && g.to === DESK && g.cite === 'ask:desk-card-order-fixture'));
    assert.equal(effort(doc, 'ask:nightly-core-tests-2026-10-11-033000').kind, 'ask');
    const w = doc.waiting.find((x) => x.id === 'desk-card-order-fixture');
    assert.equal(w.src, 'owner-queue');               // the queue row wins over the records-store duplicate
    assert.deepEqual(w.options.map((o) => o.value), ['a', 'b']);
    assert.ok(doc.waiting.some((x) => x.id === 'DEMO-NEXT-DEMO-DATE' && x.src === 'records'));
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
    assert.match(r.text, /DESK-CARD/);
  } finally { s.done(); }
});

test('rule 6 and 7: parked rows come from work-map.md; "since" filters done, a first visit says so in words', async () => {
  const s = sandbox();
  try {
    let { doc } = await model(s.paths);
    assert.deepEqual(doc.parked.map((p) => p.name), ['Trader', 'Pricing claims']);
    assert.equal(resolveCite(doc.parked[0].cite, s.paths).text.startsWith('Trader'), true);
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
  assert.equal(namesAThing('Release 2.0.28: core held'), true);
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
    assert.ok(warnings.some((w) => /WARNING DESK-CARD-TYPES-WAVE-1: Stratum run unreadable/.test(w)));
    const others = (d) => JSON.stringify(d.efforts.filter((x) => x.id !== DESK));
    assert.equal(others(doc), others(base));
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
    assert.equal(resolveCite('verdict:REL-BUNDLE-2026-12-13/notes.txt:1', s.paths).status, 400);
    assert.equal(resolveCite('verdict:REL-BUNDLE-2026-12-13/.env:1', s.paths).status, 400);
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
