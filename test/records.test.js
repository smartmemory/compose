/**
 * records.test.js — COMP-RECORDS-STORE-1
 *
 * The records store (lib/records.js), its CLI (lib/records-cli.js) and the live-state
 * migration (lib/state-migrations.js migrateLiveStateToRecords). Every store is a
 * mkdtemp root; the real live-state store is only ever copied (read), never written.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  RecordVoidError, RecordsError, applyRecordOps, attachEvidence, checkEvidenceRef, listRecords, openRecord, readRecord,
  readRecordsStore, recordsDataDir, recordsPath, transitionRecord, voidRecord,
} from '../lib/records.js';
import { recordEvidence } from '../lib/evidence.js';
import { activeOrders, buildLiveState, formatLiveStateSection, readStore } from '../lib/live-state.js';
import { migrateLiveStateToRecords } from '../lib/state-migrations.js';
import { checkoutFile } from './helpers/smart-memory-checkout.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(REPO, 'lib', 'records-cli.js');
const NOW = new Date('2026-12-12T13:00:00Z');
const made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

function ws() {
  const root = mkdtempSync(join(tmpdir(), 'compose-records-'));
  made.push(root);
  mkdirSync(join(root, '.compose', 'data'), { recursive: true });
  writeFileSync(join(root, '.compose', 'compose.json'), '{}');
  return { root, dataDir: join(root, '.compose', 'data') };
}

function cli(root, args, env = {}) {
  const e = { ...process.env, COMPOSE_EVIDENCE_STORE: join(root, 'evidence.jsonl'), ...env };
  delete e.COMPOSE_SESSION_PROFILE;
  if (env.COMPOSE_SESSION_PROFILE) e.COMPOSE_SESSION_PROFILE = env.COMPOSE_SESSION_PROFILE;
  return spawnSync(process.execPath, [CLI, ...args, '--root', root], { encoding: 'utf8', env: e });
}

const BY = 'records-test';

// ── void is final ──────────────────────────────────────────────────────────

test('void is final through transition, void, ops, open and the CLI; refusals write nothing', () => {
  const { root, dataDir } = ws();
  openRecord(dataDir, { id: 'A-1', kind: 'ask', title: 'deactivate the nudge', by: BY }, { now: NOW });
  voidRecord(dataDir, { id: 'A-1', why: 'ledger.md:519 no click needed', by: BY, successor: 'A-2' }, { now: NOW });
  const before = readFileSync(recordsPath(dataDir), 'utf8');
  for (const to of ['open', 'done', 'void']) {
    assert.throws(() => transitionRecord(dataDir, { id: 'A-1', to, by: BY, why: 'try' }), RecordVoidError, `void -> ${to}`);
  }
  assert.throws(() => voidRecord(dataDir, { id: 'A-1', why: 'again', by: BY }), RecordVoidError);
  assert.throws(() => applyRecordOps(dataDir, [
    { op: 'insert', record: { kind: 'unit', title: 'ok', by: BY } },
    { op: 'transition', id: 'A-1', to: 'open', by: BY, why: 'via ops' },
  ]), RecordVoidError, 'a batch with one move out of void is refused whole');
  assert.throws(() => applyRecordOps(dataDir, [{ op: 'insert', record: {
    id: 'B-1', kind: 'ask', title: 't', by: BY, later: [{ to: 'void', at: NOW.toISOString(), by: BY, why: 'x' }, { to: 'open', at: NOW.toISOString(), by: BY, why: 'y' }],
  } }]), RecordVoidError, 'an insert whose history leaves void is refused');
  assert.throws(() => openRecord(dataDir, { id: 'A-1', kind: 'ask', title: 'again', by: BY }), (e) => e.code === 'exists' && e.state === 'void');
  for (const to of ['open', 'done']) {
    const r = cli(root, ['transition', 'A-1', to, '--by', BY, '--why', 'cli', '--json']);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /^records: refused A-1 state=void: A-1 is void and void is final/);
    assert.equal(JSON.parse(r.stdout).refused.code, 'void_final');
  }
  assert.equal(readFileSync(recordsPath(dataDir), 'utf8'), before, 'no refusal wrote the store');
  const rec = readRecord(dataDir, 'A-1');
  assert.deepEqual(rec.transitions.map((t) => [t.from, t.to]), [[null, 'open'], ['open', 'void']]);
  assert.equal(rec.transitions[1].successor, 'A-2');
});

test('transition rules: a why for void and for done -> open; history is appended in order', () => {
  const { dataDir } = ws();
  const { record } = openRecord(dataDir, { kind: 'job', title: 'j', by: BY, keys: { label: 'l1' } }, { now: NOW });
  assert.equal(record.id, 'R-1');
  transitionRecord(dataDir, { id: 'R-1', to: 'done', by: BY, why: 'exit 0' });
  assert.throws(() => transitionRecord(dataDir, { id: 'R-1', to: 'open', by: BY }), (e) => e.code === 'bad_transition');
  assert.throws(() => transitionRecord(dataDir, { id: 'R-1', to: 'void', by: BY }), (e) => e.code === 'bad_transition');
  assert.throws(() => transitionRecord(dataDir, { id: 'R-1', to: 'done', by: BY }), (e) => e.code === 'no_change');
  transitionRecord(dataDir, { id: 'R-1', to: 'open', by: BY, why: 'rerun' });
  assert.deepEqual(readRecord(dataDir, 'R-1').transitions.map((t) => t.to), ['open', 'done', 'open']);
  assert.throws(() => transitionRecord(dataDir, { id: 'R-9', to: 'done', by: BY }), (e) => e.code === 'not_found');
});

// ── evidence ───────────────────────────────────────────────────────────────

test('attach: an unknown ev is refused, a known one attaches without changing state, durable re-check failures refuse', () => {
  const { root, dataDir } = ws();
  const store = join(root, 'evidence.jsonl');
  openRecord(dataDir, { id: 'job-1', kind: 'job', title: 'j', by: BY }, { now: NOW });
  assert.throws(() => attachEvidence(dataDir, { id: 'job-1', ev: 'ev:0123456789abcdef', note: 'report', by: BY }, { evidenceStore: store }),
    (e) => e.code === 'unknown_evidence' && e.state === 'open');
  const r = cli(root, ['attach', 'job-1', 'ev:0123456789abcdef', '--by', BY]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /refused job-1 state=open: .*not in the evidence store/);
  const ok = recordEvidence({ kind: 'sha', repo: REPO, sha: 'abcdef1', at: NOW.toISOString(), by: BY }, { store });
  const pass = (ev, o) => checkEvidenceRef(ev, { ...o, verify: () => ({ ok: true, checks: ['stub'] }) });
  const res = attachEvidence(dataDir, { id: 'job-1', ev: ok.id, note: 'report.md VERDICT: DONE', by: BY }, { evidenceStore: store, check: pass });
  assert.equal(res.attached, true);
  assert.equal(res.record.state, 'open', 'attaching evidence never changes a state');
  assert.equal(attachEvidence(dataDir, { id: 'job-1', ev: ok.id, by: BY }, { evidenceStore: store, check: pass }).attached, false);
  const fail = (ev, o) => checkEvidenceRef(ev, { ...o, verify: () => ({ ok: false, reasons: ['commit gone'] }) });
  assert.throws(() => attachEvidence(dataDir, { id: 'job-1', ev: ok.id, by: BY }, { evidenceStore: store, check: fail }),
    (e) => e.code === 'unknown_evidence' && /no longer checks: commit gone/.test(e.message));
  const log = join(root, 'job.log');
  writeFileSync(log, 'VERDICT: DONE\n');
  const timed = recordEvidence({ kind: 'log', path: log, line: 'VERDICT: DONE', at: NOW.toISOString(), by: BY }, { store });
  const late = attachEvidence(dataDir, { id: 'job-1', ev: timed.id, by: BY }, { evidenceStore: store, check: fail });
  assert.match(late.warning, /^WARNING ev:[0-9a-f]{16}: the log receipt no longer re-checks \(commit gone\)/);
  assert.equal(readRecord(dataDir, 'job-1').evidence.length, 2);
});

// ── the store ──────────────────────────────────────────────────────────────

test('a corrupt store refuses writes and reads, and is never overwritten', () => {
  const { root, dataDir } = ws();
  writeFileSync(recordsPath(dataDir), '{ torn');
  assert.throws(() => openRecord(dataDir, { kind: 'unit', title: 'u', by: BY }), (e) => e instanceof RecordsError && e.code === 'corrupt');
  assert.throws(() => listRecords(dataDir), (e) => e.code === 'corrupt');
  const r = cli(root, ['open', '--kind', 'unit', '--title', 'u', '--by', BY]);
  assert.equal(r.status, 1, 'corrupt is an error, not a refusal');
  assert.equal(readFileSync(recordsPath(dataDir), 'utf8'), '{ torn');
});

test('two processes writing at once do not tear the store', async () => {
  const { dataDir } = ws();
  const n = 40;
  const script = `import { openRecord } from ${JSON.stringify(join(REPO, 'lib', 'records.js'))};
    for (let i = 0; i < ${n}; i++) openRecord(process.argv[1], { kind: 'job', title: process.argv[2] + '-' + i, by: 'w' });`;
  const run = (tag) => new Promise((res, rej) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', script, dataDir, tag], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('exit', (code) => (code === 0 ? res() : rej(new Error(`writer ${tag} exited ${code}: ${err}`))));
  });
  await Promise.all([run('a'), run('b')]);
  const store = readRecordsStore(dataDir);
  assert.equal(store.records.length, 2 * n);
  assert.equal(new Set(store.records.map((r) => r.id)).size, 2 * n, 'every id unique');
  assert.equal(store.next_seq, 2 * n + 1);
});

test('the root comes from an argument, COMPOSE_RECORDS_ROOT, or the workspace at or above cwd', () => {
  const { root, dataDir } = ws();
  assert.equal(recordsDataDir({ root }), dataDir);
  assert.equal(recordsDataDir({ env: { COMPOSE_RECORDS_ROOT: root }, cwd: '/' }), dataDir);
  mkdirSync(join(root, 'sub'));
  assert.equal(recordsDataDir({ env: {}, cwd: join(root, 'sub') }), dataDir);
  assert.throws(() => recordsDataDir({ root: tmpdir() + '/no-such-compose-root' }), (e) => e.code === 'workspace');
});

// ── the migration ──────────────────────────────────────────────────────────

function order(id, extra = {}) {
  return { id, text: `order ${id}`, at: '2026-12-01T00:00:00.000Z', source: 'OWNER ledger.md:1', by: 'owner-chat', added_at: '2026-12-01T00:00:01.000Z', expires: null, superseded_by: null, superseded_at: null, ...extra };
}

test('migration: superseded -> void with successor, expired -> done, open stays open; idempotent; live-state untouched', () => {
  const { dataDir } = ws();
  const live = { version: 1, rules_dir: null, next_seq: 5, live_orders: [
    order('LO-1', { superseded_by: 'LO-2', superseded_at: '2026-12-02T00:00:00.000Z', supersede_reason: 'replaced' }),
    order('LO-2'),
    order('LO-3', { expires: '2026-12-05T00:00:00.000Z' }),
    order('LO-4', { superseded_by: 'OWNER ledger.md:9', superseded_at: '2026-12-03T00:00:00.000Z' }),
  ] };
  writeFileSync(join(dataDir, 'live-state.json'), JSON.stringify(live));
  const liveBytes = readFileSync(join(dataDir, 'live-state.json'), 'utf8');
  const m = migrateLiveStateToRecords(dataDir, { now: NOW });
  assert.deepEqual(m.created, ['LO-1', 'LO-2', 'LO-3', 'LO-4']);
  assert.equal(m.active_before, 1);
  assert.equal(m.active_after, 1);
  const st = Object.fromEntries(listRecords(dataDir, { kind: 'decision' }).map((r) => [r.id, r]));
  assert.equal(st['LO-1'].state, 'void');
  assert.equal(st['LO-1'].transitions.at(-1).successor, 'LO-2');
  assert.equal(st['LO-1'].transitions.at(-1).why, 'replaced');
  assert.equal(st['LO-4'].transitions.at(-1).successor, 'OWNER ledger.md:9');
  assert.equal(st['LO-3'].state, 'done');
  assert.equal(st['LO-3'].transitions.at(-1).why, 'expired');
  assert.equal(st['LO-2'].state, 'open');
  assert.deepEqual(st['LO-2'].data, live.live_orders[1], 'the order is kept verbatim');
  const recBytes = readFileSync(recordsPath(dataDir), 'utf8');
  const again = migrateLiveStateToRecords(dataDir, { now: NOW });
  assert.deepEqual([again.created, again.voided, again.done], [[], [], []]);
  assert.equal(readFileSync(recordsPath(dataDir), 'utf8'), recBytes, 'a second run writes nothing');
  assert.equal(readFileSync(join(dataDir, 'live-state.json'), 'utf8'), liveBytes, 'live-state.json is never written');
});

test('migration never moves a void decision record, even when live-state still calls its order active', () => {
  const { dataDir } = ws();
  writeFileSync(join(dataDir, 'live-state.json'), JSON.stringify({ version: 1, rules_dir: null, next_seq: 3, live_orders: [order('LO-1'), order('LO-2')] }));
  migrateLiveStateToRecords(dataDir, { now: NOW });
  voidRecord(dataDir, { id: 'LO-1', why: 'retired by hand', by: BY });
  const m = migrateLiveStateToRecords(dataDir, { now: NOW });
  assert.deepEqual([m.created, m.voided, m.done], [[], [], []]);
  assert.equal(readRecord(dataDir, 'LO-1').state, 'void');
  assert.equal(m.active_before, 2);
  assert.equal(m.active_after, 1, 'the void record keeps its order out');
});

// The real store, copied (read only) into a tmp root. RECORDS_TEST_LIVE_STATE names another copy.
const REAL = process.env.RECORDS_TEST_LIVE_STATE || checkoutFile('.compose', 'data', 'live-state.json');
test('migration on a copy of the real live-state store is lossless: active before = after, view byte-identical', { skip: REAL && existsSync(REAL) ? false : `no live-state store ${REAL ? `at ${REAL}` : 'on this machine'}` }, (t) => {
  const { root, dataDir } = ws();
  copyFileSync(REAL, join(dataDir, 'live-state.json'));
  const live = readStore(dataDir);
  const view1 = buildLiveState({ root, dataDir, workspaceId: 'copy', now: NOW });
  const text1 = formatLiveStateSection(view1);
  const m = migrateLiveStateToRecords(dataDir, { now: NOW });
  const text2 = formatLiveStateSection(buildLiveState({ root, dataDir, workspaceId: 'copy', now: NOW }));
  t.diagnostic(`orders=${live.live_orders.length} active_before=${m.active_before} active_after=${m.active_after} created=${m.created.length} void=${listRecords(dataDir, { state: 'void' }).length}`);
  assert.equal(m.created.length, live.live_orders.length);
  assert.equal(m.active_before, activeOrders(live, NOW).length);
  assert.equal(m.active_after, m.active_before);
  assert.equal(text2, text1);
  for (const o of live.live_orders.filter((x) => x.superseded_by)) {
    const r = readRecord(dataDir, o.id);
    assert.equal(r.state, 'void', o.id);
    assert.equal(r.transitions.at(-1).successor, o.superseded_by, o.id);
  }
  assert.deepEqual(migrateLiveStateToRecords(dataDir, { now: NOW }).created, []);
});

// ── the CLI ────────────────────────────────────────────────────────────────

test('CLI: open, read, list, migrate with --json; profile guard on ask and decision writes only', () => {
  const { root } = ws();
  let r = cli(root, ['open', '--kind', 'ask', '--id', 'Q-1', '--title', 'a question', '--key', 'unit=U-1', '--by', BY, '--json']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).record.keys.unit, 'U-1');
  r = cli(root, ['list', '--kind', 'ask', '--state', 'open', '--json']);
  assert.deepEqual(JSON.parse(r.stdout).records.map((x) => x.id), ['Q-1']);
  r = cli(root, ['void', 'Q-1', '--why', 'w', '--by', BY], { COMPOSE_SESSION_PROFILE: 'implementer' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /refused Q-1 .*not available to profile 'implementer'/);
  r = cli(root, ['open', '--kind', 'job', '--id', 'label-1', '--title', 'a job', '--by', BY], { COMPOSE_SESSION_PROFILE: 'implementer' });
  assert.equal(r.status, 0, 'a job record is open to a worker profile');
  r = cli(root, ['open', '--kind', 'ask', '--title', 'no by']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--by <who> is required/);
  r = cli(root, ['read', 'Q-1']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^Q-1 ask open: a question/);
  r = cli(root, ['migrate', '--json']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).created, []);
});
