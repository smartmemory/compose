/**
 * COMP-UNIT-RECORD-PANEL-1: the unit record join (lib/unit-record.js) and its two routes (server/unit-record-routes.js).
 * Rows and file names have the shape of a real ops tree:
 * LEMON-CELLAR-FLOWER-LADDER-1 (land refused, review with findings), WIKI-EGRESS-ANCHOR-1 (parked, reason in `decision`),
 * WIKI-GRAPH-PIXI-GPU-1 (blocked, nothing recorded, no review), COTTON-SECRETS-CLOVER-1 (a sealed-looking name that is served).
 * The routes run on a loopback ephemeral port over a temp copy of that shape.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { fileAttempts } from '../server/unit-file-evidence.js';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildUnitRecord, checkUnitId, fileKind, jobsOf, ledgerEntriesFor, openRefusals, parseLandTsv, verdictLine, waveOf, waveStepOf, whyOf,
} from '../lib/unit-record.js';
import { attachUnitRecordRoutes } from '../server/unit-record-routes.js';

const LAND_TSV = [
  'when\tunit\trepo\twide_order\tgate_min\trepair_min\toutcome',
  '2026-12-01T11:47:24\tLEMON-CELLAR-FLOWER-LADDER-1\tcore\tpost\t20.1\t-\trefused:own-tests-failed',
  '2026-12-01T12:13:46\tLEMON-CELLAR-FLOWER-LADDER-1\tcore\tpost\t21.0\t-\trefused:own-tests-failed',
  '2026-11-25T13:30:00\tSNAPSHOT-LANTERN-CANDLE-1\tcore\tpost\t1.0\t-\tlanded',
  '2026-11-25T14:04:00\tSNAPSHOT-LANTERN-CANDLE-1\tservice\tpost\t1.0\t-\trefused:own-tests-failed',
  '2026-11-25T16:49:00\tSNAPSHOT-LANTERN-CANDLE-1\tservice\tpost\t1.0\t-\tlanded',
].join('\n');
const PARKED = {
  id: 'WIKI-EGRESS-ANCHOR-1', state: 'parked', ready_at: '2026-10-17T22:26:24Z', filed_at: '2026-10-17T22:26:24Z',
  decision: 'OWNER-ABSENT owner-chat 2026-10-18 06:48: accept as documented; anchor on the receiver host once box2/box1 exists (reversible, in digest)',
};
const BLOCKED = { id: 'WIKI-GRAPH-PIXI-GPU-1', state: 'blocked', filed_at: '2026-10-19T23:52:38Z', reviews: [], fixes: [] };
const TEARDOWN = { id: 'LEMON-CELLAR-FLOWER-LADDER-1', state: 'review', dispatched_at: '2026-12-01T02:32:59Z', author_done_at: '2026-12-01T02:49:33Z' };

describe('unit id and file checks', () => {
  for (const [id, status] of [['../units/X', 400], ['/etc/passwd', 400], ['A..B', 400], ['.env', 400], ['', 400], ['a/b', 400],
    ['GTM-SOMEBODY-ASKS-1', 403], ['gtm-other2-asks-7', 403], ['cofounder-terms', 403], ['COFOUNDER-TALK-1', 403],
    ['secrets', 403], ['sealed', 403], ['sm-deliver', 403], ['deploy.env', 403], ['keys', 403]]) {
    it(`refuses ${JSON.stringify(id)} with ${status}`, () => assert.equal(checkUnitId(id).status, status));
  }
  for (const id of ['LEMON-CELLAR-FLOWER-LADDER-1', 'COTTON-SECRETS-CLOVER-1', 'SAILOR-SPOON-THIMBLE-ROCKET-CELLAR-1', 't7a-e', 'CONN-GCAL-1b']) {
    it(`serves ${id}`, () => assert.equal(checkUnitId(id).ok, true));
  }
  it('offers only record markdown files', () => {
    assert.deepEqual(['brief.md', 'report-land.md', 'review-r1.md', 'verdict-review-r1.md', 'real-use-notes.md', 'review-brief.md'].map(fileKind),
      ['brief', 'report', 'review', 'verdict', 'notes', 'review']);
    for (const n of ['job-11-sonnet.log', 'x.job.json', 'x.exit', '.env', 'brief.md.env', 'filed.md', '../brief.md', 'brief-x.txt']) assert.equal(fileKind(n), null, n);
  });
});

describe('source parsers', () => {
  it('reads the last VERDICT line', () => {
    assert.equal(verdictLine('# r\nVERDICT: draft\nbody\nVERDICT: FINDINGS HIGH=2 MEDIUM=0 LOW=1\n'), 'VERDICT: FINDINGS HIGH=2 MEDIUM=0 LOW=1');
    assert.equal(verdictLine('no verdict here'), null);
  });
  it('parses land-time.tsv by header and finds the refusals no landing cleared', () => {
    const rows = parseLandTsv(LAND_TSV);
    assert.equal(rows.length, 5);
    assert.deepEqual(openRefusals(rows.filter((r) => r.unit === 'LEMON-CELLAR-FLOWER-LADDER-1')).map((r) => r.when), ['2026-12-01T12:13:46']);
    assert.deepEqual(openRefusals(rows.filter((r) => r.unit === 'SNAPSHOT-LANTERN-CANDLE-1')), [], 'a later landing on the repo clears its refusal');
    assert.deepEqual(parseLandTsv('no\theader\n1\t2'), []);
  });
  it('reads the wave line and its step', () => {
    assert.equal(waveOf('build-class: feature\nwave: COMP-UNIT-RECORD-WAVE-1\nmodel: opus'), 'COMP-UNIT-RECORD-WAVE-1');
    assert.equal(waveOf('wave: ../x'), null);
    const doc = { flows: { wave: { steps: [{ id: 'a', do: 'BUILD unit=X-1 brief=b' }, { id: 'b', do: 'BUILD unit=X-10 brief=b', after: ['a'] }] } } };
    assert.deepEqual(waveStepOf(doc, 'X-10'), { step: 'b', after: ['a'] });
    assert.deepEqual(waveStepOf(doc, 'X-1'), { step: 'a', after: [] });
  });
  it('lets the exit file win over a stale running meta', () => {
    const [j] = jobsOf([{ label: 'job-11-sonnet', state: 'running', session: 'owner-chat', started: '2026-12-01T10:32:59+08:00', work_kind: 'author' }],
      { 'job-11-sonnet': '0 1796093373\n' });
    assert.equal(j.status, 'ended 0');
    assert.equal(j.exitFrom, 'exit file');
    assert.equal(j.endedAt, 1796093373000);
  });
  it('matches ledger lines on the whole id only', () => {
    const e = (line, raw) => ({ line, ts: 1, raw, who: 'x', body: raw });
    const hits = ledgerEntriesFor([e(1, '- 12:16 s1: X-1 done'), e(2, '- 12:17 s1: X-10 done'), e(3, '- 12:18 s1: X-1b'), e(4, '(X-1)')], 'X-1');
    assert.deepEqual(hits.map((h) => h.line), [1, 4]);
  });
});

describe('record fields', () => {
  it('WHY: land refused, since the last refusal (not today)', () => {
    const w = whyOf({ row: TEARDOWN, landRows: parseLandTsv(LAND_TSV).filter((r) => r.unit === TEARDOWN.id) });
    assert.equal(w.text, 'land refused on core: own-tests-failed');
    assert.equal(w.since, Date.parse('2026-12-01T12:13:46'));
    assert.equal(w.source, 'land outcomes');
  });
  it('WHY: parked reason from the decision field, since not recorded', () => {
    const w = whyOf({ row: PARKED });
    assert.match(w.text, /^parked: decision OWNER-ABSENT owner-chat 2026-10-18 06:48/);
    assert.equal(w.since, null);
    assert.equal(w.source, 'stamp decision');
  });
  it('WHY: nothing recorded says so', () => assert.equal(whyOf({ row: BLOCKED }).text, 'no reason recorded'));
  it('WHY and WAITS ON: an open owner wait', () => {
    const row = { id: 'U-1', state: 'review', owner_waits: [{ start: '2026-12-02T01:00:00Z', end: null, why: 'pick a or b' }] };
    const r = buildUnitRecord({ id: 'U-1', row });
    assert.equal(r.why.text, 'waits on the owner: pick a or b');
    assert.deepEqual(r.waitsOn.map((w) => w.what), ['the owner']);
  });
  it('WAITS ON: wave predecessors, the Cadence list and a seat', () => {
    const r = buildUnitRecord({
      id: 'U-1', wave: { wave: 'W-1', step: 'b', after: ['a'] },
      jobMetas: [{ label: 'u-opus', state: 'waiting', started: '2026-12-02T01:00:00Z', cadence_list: { listed: false } }],
    });
    assert.deepEqual(r.waitsOn.map((w) => w.what), ['wave W-1 step a (before b)', 'the Cadence list refresh (not listed at launch)', 'a seat']);
  });
  it('A02-N6: a landed unit waits on nothing its wave or its launch asked for, and says that it landed', () => {
    const row = { id: 'U-1', state: 'landed', landed_at: '2026-12-02T03:00:00Z' };
    const r = buildUnitRecord({ id: 'U-1', row, wave: { wave: 'W-1', step: 'b', after: ['a'] },
      jobMetas: [{ label: 'u-opus', state: 'done', started: '2026-12-02T01:00:00Z', cadence_list: { listed: false } }], exits: { 'u-opus': '0 1796093373' } });
    assert.deepEqual(r.waitsOn, []);
    assert.equal(r.why.text, 'landed: nothing holds it');
    assert.equal(r.why.since, Date.parse('2026-12-02T03:00:00Z'));
  });
  it('C5-A14-2: waits on the units its row names, until each of them has landed', () => {
    const waits = (depends_on, state = 'ready') => buildUnitRecord({
      id: 'U-1', row: { id: 'U-1', state, depends_on },
      stateOfUnit: (id) => ({ 'NOTE-1': 'authoring', 'DONE-1': 'landed', 'cofounder-terms': 'review' })[id] ?? null,
    }).waitsOn;
    assert.deepEqual(waits(['NOTE-1', 'DONE-1']), [{ what: 'NOTE-1 (authoring)', since: null, source: 'lane list' }]);
    assert.deepEqual(waits('desk:NOTE-1, NOT-FILED-1').map((w) => w.what), ['NOTE-1 (authoring)', 'NOT-FILED-1 (not filed)']);
    assert.deepEqual(waits(['cofounder-terms']).map((w) => w.what), ['a private work item (review)'], 'no private name on the screen');
    assert.deepEqual(waits('a b!').map((w) => w.what), ['work items whose list cannot be read']);
    assert.deepEqual(waits([]), []);
    assert.deepEqual(waits(['NOTE-1'], 'landed'), [], 'a landed unit waits on nothing');
  });
  it('A02-N6: an earlier wave step that is done is no longer waited for', () => {
    const waits = (done) => buildUnitRecord({ id: 'U-1', row: { id: 'U-1', state: 'authoring' }, wave: { wave: 'W-1', step: 'c', after: ['a', 'b'], done } }).waitsOn.map((w) => w.what);
    assert.deepEqual(waits(['a']), ['wave W-1 step b (before c)']);
    assert.deepEqual(waits(['a', 'b']), []);
  });
  it('a record with no stamp row still stands on the folder, land rows and job', () => {
    const r = buildUnitRecord({
      id: TEARDOWN.id, landRows: parseLandTsv(LAND_TSV).filter((x) => x.unit === TEARDOWN.id),
      files: [
        { name: 'review-brief.md', kind: 'review', size: 10, mtimeMs: 3, verdict: null },
        { name: 'review-r1.md', kind: 'review', size: 10, mtimeMs: 2, verdict: 'VERDICT: FINDINGS HIGH=2 MEDIUM=0 LOW=1' },
        { name: 'report-land.md', kind: 'report', size: 10, mtimeMs: 4, verdict: 'VERDICT: READY TO LAND core-main c24e70966ecc' },
      ],
      jobMetas: [{ label: 'job-11-sonnet', state: 'running', started: '2026-12-01T10:32:59+08:00' }], exits: { 'job-11-sonnet': '0 1796093373' },
    });
    assert.equal(r.stampRow, false);
    assert.equal(r.step, null);
    assert.equal(r.why.text, 'land refused on core: own-tests-failed');
    assert.equal(r.verdicts.review.line, 'VERDICT: FINDINGS HIGH=2 MEDIUM=0 LOW=1');
    assert.equal(r.verdicts.review.file, 'review-r1.md');
    assert.deepEqual(r.verdicts.review.withoutVerdict, ['review-brief.md']);
    assert.equal(r.job.status, 'ended 0');
    assert.deepEqual(r.events.slice(0, 3).map((e) => [e.source, e.what]), [
      ['land', 'land refused on core: own-tests-failed'], ['land', 'land refused on core: own-tests-failed'], ['job', 'job job-11-sonnet ended 0'],
    ]);
  });
  it('no review: says so, and events cap at 8 newest first', () => {
    const row = { id: 'U-1', state: 'authoring' };
    for (let i = 0; i < 12; i += 1) row[`s${i}_at`] = new Date(Date.UTC(2026, 11, 1, i)).toISOString();
    const r = buildUnitRecord({ id: 'U-1', row });
    assert.equal(r.verdicts.review.count, 0);
    assert.equal(r.verdicts.review.line, null);
    assert.equal(r.events.length, 8);
    assert.equal(r.events[0].what, 's11');
  });
});

describe('routes', () => {
  let root; let server; let base; let env;
  const get = async (path) => { const res = await fetch(base + path); return { status: res.status, body: await res.json() }; };
  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'unit-record-'));
    const q = join(root, 'ops/queues'); const units = join(root, 'ops/units'); const coord = join(root, 'ops/coordination');
    for (const d of [q, coord, join(units, TEARDOWN.id), join(units, 'COTTON-SECRETS-CLOVER-1'), join(units, 'GTM-SOMEBODY-ASKS-1'), join(units, 'W-1')]) mkdirSync(d, { recursive: true });
    writeFileSync(join(q, 'wiki-units.json'), JSON.stringify({ units: [PARKED, BLOCKED] }));
    writeFileSync(join(q, 'broken-units.json'), '{not json');
    const t = join(units, TEARDOWN.id);
    writeFileSync(join(t, 'brief.md'), '# brief\nwave: W-1\n');
    writeFileSync(join(t, 'review-r1.md'), 'body\nVERDICT: FINDINGS HIGH=2 MEDIUM=0 LOW=1\n');
    writeFileSync(join(t, 'report.md'), 'x'.repeat(300 * 1024));
    writeFileSync(join(t, 'report-bin.md'), Buffer.from([0x50, 0, 0x51]));
    writeFileSync(join(t, 'job-11-sonnet.log'), 'log');
    writeFileSync(join(t, 'job-11-sonnet.job.json'), JSON.stringify({ label: 'job-11-sonnet', state: 'running', session: 'owner-chat', started: '2026-12-01T10:32:59+08:00' }));
    writeFileSync(join(t, 'job-11-sonnet.exit'), '0 1796093373\n');
    symlinkSync('/etc/hosts', join(t, 'review-link.md'));
    utimesSync(join(t, 'review-r1.md'), 1, 1);
    writeFileSync(join(units, 'W-1', 'wave.stratum.yaml'), 'flows:\n  wave:\n    steps:\n      - id: first\n        do: "BUILD unit=OTHER-1 brief=b"\n      - id: build_record\n        do: "BUILD unit=LEMON-CELLAR-FLOWER-LADDER-1 brief=b"\n        after: [first]\n');
    writeFileSync(join(units, 'COTTON-SECRETS-CLOVER-1', 'brief.md'), '# admin secrets view\n');
    writeFileSync(join(units, 'GTM-SOMEBODY-ASKS-1', 'brief.md'), 'private');
    writeFileSync(join(root, 'land.tsv'), LAND_TSV);
    writeFileSync(join(coord, 'ledger.md'), '# Ledger\n- 2026-12-01 12:16 owner-chat: LEMON-CELLAR-FLOWER-LADDER-1 re-review launched\n- 12:20 owner-chat: TEARDOWN-CORE-RED-BOARD-10 unrelated\n');
    env = { COMPOSE_PROCESS_QUEUES_DIR: q, COMPOSE_PROCESS_EXTRA: '', COMPOSE_UNIT_RECORD_LAND_FILE: join(root, 'land.tsv'), COMPOSE_DECISIONS_LEDGER: join(coord, 'ledger.md'), WAVE_CLAIMS_DIR: join(root, 'claims') };
    const app = express();
    attachUnitRecordRoutes(app, { env, warn: () => {}, info: () => {} });
    server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => { server?.close(); rmSync(root, { recursive: true, force: true }); });

  it('serves a record with every source named, partial stamps said so', async () => {
    const { status, body } = await get(`/api/units/${TEARDOWN.id}/record`);
    assert.equal(status, 200);
    assert.equal(body.why.text, 'land refused on core: own-tests-failed');
    assert.deepEqual(body.waitsOn.map((w) => w.what), ['wave W-1 step first (before build_record)']);
    assert.equal(body.job.status, 'ended 0');
    assert.deepEqual(body.files.map((f) => f.name), ['brief.md', 'report-bin.md', 'report.md', 'review-r1.md'], 'no log, meta, exit or symlink');
    assert.match(body.sources.stamps, /^partial \(broken: not JSON\)/);
    assert.equal(body.sources.ledger, 'ok');
    assert.deepEqual(body.events.filter((e) => e.source === 'ledger').map((e) => e.ref), ['ledger.md:2']);
  });
  it('C5-A14-2: the record looks the prerequisites of a unit up in every lane', async () => {
    const own = mkdtempSync(join(tmpdir(), 'unit-record-deps-')); // its own server: the rows are cached for two minutes
    const queues = join(own, 'ops/queues'); mkdirSync(queues, { recursive: true });
    const lane = (name, units) => writeFileSync(join(queues, `${name}-units.json`), JSON.stringify({ units }));
    lane('desk', [{ id: 'NOTE-2', state: 'ready', depends_on: ['NOTE-1', 'BASE-1'] }]);
    lane('side', [{ id: 'NOTE-1', state: 'authoring' }, { id: 'BASE-1', state: 'landed' }]);
    const app = express();
    attachUnitRecordRoutes(app, { env: { COMPOSE_PROCESS_QUEUES_DIR: queues, COMPOSE_PROCESS_EXTRA: '', COMPOSE_UNIT_RECORD_LAND_FILE: join(own, 'land.tsv'), COMPOSE_DECISIONS_LEDGER: join(own, 'ledger.md'), WAVE_CLAIMS_DIR: join(own, 'claims') }, warn: () => {}, info: () => {} });
    const s = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
    try {
      const body = await (await fetch(`http://127.0.0.1:${s.address().port}/api/units/NOTE-2/record`)).json();
      assert.deepEqual(body.waitsOn.map((w) => w.what), ['NOTE-1 (authoring)']);
    } finally { s.close(); rmSync(own, { recursive: true, force: true }); }
  });
  it('F-07: an id in two lanes is known, names both lanes and guesses none', async () => {
    const own = mkdtempSync(join(tmpdir(), 'unit-record-twin-')); // its own server: the rows are cached for two minutes
    const queues = join(own, 'ops/queues'); mkdirSync(queues, { recursive: true });
    for (const lane of ['desk', 'side']) writeFileSync(join(queues, `${lane}-units.json`), JSON.stringify({ units: [{ ...PARKED, id: 'TWIN-1' }] }));
    const app = express();
    attachUnitRecordRoutes(app, { env: { COMPOSE_PROCESS_QUEUES_DIR: queues, COMPOSE_PROCESS_EXTRA: '', COMPOSE_UNIT_RECORD_LAND_FILE: join(own, 'land.tsv'), COMPOSE_DECISIONS_LEDGER: join(own, 'ledger.md'), WAVE_CLAIMS_DIR: join(own, 'claims') }, warn: () => {}, info: () => {} });
    const twin = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    try {
      const res = await fetch(`http://127.0.0.1:${twin.address().port}/api/units/TWIN-1/record`);
      const body = await res.json();
      assert.equal(res.status, 200);
      assert.deepEqual([body.filed, body.lane, body.step], [['desk', 'side'], null, null]);
    } finally { twin.close(); rmSync(own, { recursive: true, force: true }); }
    assert.equal((await get(`/api/units/${TEARDOWN.id}/record`)).body.filed, undefined);
  });
  it('E-12: names the Stratum run of its wave; no run, an odd run id or an unreadable claims file keeps the wave', async () => {
    const wave = async () => (await get(`/api/units/${TEARDOWN.id}/record`)).body;
    const claims = (text) => { mkdirSync(join(root, 'claims'), { recursive: true }); writeFileSync(join(root, 'claims', 'W-1.json'), text); };
    const kept = { wave: 'W-1', step: 'build_record', after: ['first'] };
    assert.deepEqual((await wave()).wave, { ...kept, run: null }, 'the wave was not started yet');
    claims(JSON.stringify({ run_id: 'f49fedba-1' }));
    assert.deepEqual((await wave()).wave, { ...kept, run: 'f49fedba-1' });
    claims(JSON.stringify({ run_id: 'f49fedba-1', claims: { first: { status: 'done' } } }));
    assert.deepEqual((await wave()).waitsOn, [], 'A02-N6: the earlier step is done in the launcher record');
    claims(JSON.stringify({ run_id: '../x' }));
    assert.equal((await wave()).wave.run, null);
    claims('{not json');
    const body = await wave();
    assert.deepEqual(body.wave, { ...kept, run: null });
    assert.notEqual(body.sources['wave run'], 'ok');
    assert.notEqual(body.sources['wave run'], undefined);
  });
  it('A02-N10: counts the jobs in subfolders, each with its own end', async () => {
    const t = join(root, 'ops/units', 'COTTON-SECRETS-CLOVER-1');
    for (const [dir, exit] of [['pass-1', '0 1796093373'], ['pass-1/again', '1 1796093400']]) {
      mkdirSync(join(t, dir), { recursive: true });
      writeFileSync(join(t, dir, 'check.job.json'), JSON.stringify({ label: 'check', state: 'running', started: '2026-12-01T10:32:59+08:00' }));
      writeFileSync(join(t, dir, 'check.exit'), exit + '\n');
    }
    symlinkSync(join(root, 'ops/units', TEARDOWN.id), join(t, 'linked'));
    const { body } = await get('/api/units/COTTON-SECRETS-CLOVER-1/record');
    assert.deepEqual([body.jobCount, body.sources.jobs], [2, 'ok']);
    assert.deepEqual(body.events.filter((e) => e.source === 'job' && / ended /.test(e.what)).map((e) => e.what).sort(), ['job check ended 0', 'job check ended 1']);
  });
  it('C9-G08-1: a worker that died without a word is not running, and an unread program list is said', async () => {
    const t = join(root, 'ops/units', 'WIKI-GRAPH-PIXI-GPU-1');
    mkdirSync(t, { recursive: true });
    const began = Date.now() / 1000 - 600;
    const own = (programs) => {
      const app = express();
      attachUnitRecordRoutes(app, { env, programs, warn: () => {}, info: () => {} });
      return new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    };
    const me = { pid: process.pid, group: process.pid, started: 1, command: 'node' };
    const at = async (list) => {
      const s = await own(() => list);
      try { return await (await fetch(`http://127.0.0.1:${s.address().port}/api/units/WIKI-GRAPH-PIXI-GPU-1/record`)).json(); } finally { s.close(); }
    };
    writeFileSync(join(t, 'quiet.job.json'), JSON.stringify({ label: 'quiet', state: 'running', pid: 4242, mark: 'quiet:1', started_ts: began }));
    try {
      assert.equal((await at([me])).job.status, 'ended without a result');
      assert.equal((await at([me, { pid: 4242, group: 4242, started: began, command: 'bash' }])).job.status, 'running');
      const unread = await at(null);
      assert.equal(unread.job.status, 'running');
      assert.match(unread.sources.jobs, /program list/);
    } finally { rmSync(t, { recursive: true, force: true }); }
  });
  it('A02-N6: an unreadable brief leaves the wave unknown, it does not read as no wave', async () => {
    const brief = join(root, 'ops/units', TEARDOWN.id, 'brief.md');
    chmodSync(brief, 0o000);
    try {
      const { body } = await get(`/api/units/${TEARDOWN.id}/record`);
      assert.equal(body.wave, null);
      assert.match(body.sources.wave, /^unreadable/);
    } finally { chmodSync(brief, 0o644); }
  });
  it('reads a stamp-only unit and says the folder is not found', async () => {
    const { body } = await get('/api/units/WIKI-GRAPH-PIXI-GPU-1/record');
    assert.equal(body.why.text, 'no reason recorded');
    assert.equal(body.sources['unit folder'], 'not found');
    assert.equal(body.verdicts.review.line, null);
  });
  it('404s an unknown unit and refuses traversal, private and sealed ids', async () => {
    assert.equal((await get('/api/units/NOPE-1/record')).status, 404);
    assert.equal((await get('/api/units/GTM-SOMEBODY-ASKS-1/record')).status, 403);
    assert.equal((await get('/api/units/GTM-SOMEBODY-ASKS-1/file?name=brief.md')).status, 403);
    assert.equal((await get('/api/units/cofounder-terms/record')).status, 403);
    assert.equal((await get('/api/units/secrets/record')).status, 403);
    assert.equal((await get('/api/units/..%2F..%2Fetc/record')).status, 400);
    assert.equal((await get('/api/units/A..B/file?name=brief.md')).status, 400);
    assert.equal((await get('/api/units/COTTON-SECRETS-CLOVER-1/record')).status, 200);
  });
  it('pins the whole revision even when an edit is beyond the preview', async () => {
    const route = `/api/units/${TEARDOWN.id}`;
    const file = join(root, 'ops/units', TEARDOWN.id, 'report.md');
    const original = 'x'.repeat(300 * 1024);
    const load = async () => (await get(route+'/record')).body.files.find(f => f.name === 'report.md');
    const first = await load();
    assert.match(first.revision, /^[0-9a-f]{64}$/);
    assert.deepEqual(first.attempts, []);
    const path = route+'/file?name=report.md&revision=';
    assert.equal((await get(path+first.revision)).body.revision, first.revision);
    assert.equal((await get(path+'invalid')).status, 400);
    try {
      writeFileSync(file, original.slice(0,-1)+'y');
      const changed = await get(path+first.revision);
      assert.equal(changed.status, 409);
      assert.equal(changed.body.text, undefined);
      const updated = await load();
      assert.notEqual(updated.revision, first.revision);
      assert.equal((await get(path+updated.revision)).status, 200);
    } finally {
      writeFileSync(file, original);
    }
  });

  it('serves a record file, caps an oversized one and refuses binary, symlinked and unlisted names', async () => {
    const ok = await get(`/api/units/${TEARDOWN.id}/file?name=review-r1.md`);
    assert.equal(ok.status, 200);
    assert.match(ok.body.text, /VERDICT: FINDINGS/);
    const big = await get(`/api/units/${TEARDOWN.id}/file?name=report.md`);
    assert.equal(big.body.truncated, true);
    assert.equal(big.body.text.length, 256 * 1024);
    assert.equal(big.body.size, 300 * 1024);
    assert.equal((await get(`/api/units/${TEARDOWN.id}/file?name=report-bin.md`)).status, 415);
    assert.equal((await get(`/api/units/${TEARDOWN.id}/file?name=review-link.md`)).status, 403);
    assert.equal((await get(`/api/units/${TEARDOWN.id}/file?name=job-11-sonnet.log`)).status, 403);
    assert.equal((await get(`/api/units/${TEARDOWN.id}/file?name=..%2F..%2Fland.tsv`)).status, 403);
    assert.equal((await get(`/api/units/${TEARDOWN.id}/file?name=review-r9.md`)).status, 404);
  });
  it('says which source failed when the ledger cannot be read', async () => {
    rmSync(join(root, 'ops/coordination/ledger.md'));
    const { body } = await get(`/api/units/${TEARDOWN.id}/record`);
    assert.equal(body.sources.ledger, 'not found');
    assert.equal(body.why.text, 'land refused on core: own-tests-failed');
  });
});

it('matches the exact review artifact across attempts without inferring from a filename', () => {
  const file = {name:'brief.md', revision:'a'.repeat(64)};
  const input = {locator:'ops/units/TEST/brief.md', sha256:file.revision};
  const one = {folder:'ops/units/TEST',id:'one',revision:1,input};
  const two = {...one,id:'two',revision:2};
  assert.deepEqual(fileAttempts(file, [one, two]), [
    {id:'one',revision:1,role:'input'}, {id:'two',revision:2,role:'input'},
  ]);
  assert.deepEqual(fileAttempts(file, [{...one,folder:'other/TEST'}]), []);
  assert.deepEqual(fileAttempts({...file,revision:'b'.repeat(64)}, [one]), []);
});
