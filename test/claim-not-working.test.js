// tree-wide: copies test/fixtures/efforts
/**
 * C9-G08-3, C9-G08-1: a step of a wave that is only TAKEN is not work that runs. The Overview (lib/efforts.js) and the initiative
 * paths (lib/initiative-paths.js) ask the job itself how it is, by the one rule of lib/job-life.js, as Lanes, Flow and Board do.
 */
import './helpers/git-env-scrub.js';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildEfforts } from '../lib/efforts.js';
import { readEffortsSources } from '../lib/efforts-sources.js';
import { loadInitiativePaths } from '../lib/initiative-paths.js';
import { buildWorld, readWorld } from './fixtures/initiative-paths/build-world.js';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'efforts');
const NOW = Date.parse('2026-12-14T02:00:00Z');
const AT = '2026-12-14T01:00:00Z';
const BEGAN = Date.parse(AT) / 1000;
const RUN = 'a8509449-1f84-43dd-bcff-4fef5cd0ed82';
const WAVE = 'NAPKIN-CARD-TYPES-WAVE-1';
const UNIT = 'NAPKIN-CARD-LOOK-AT-THIS-1';
const JOB = 'look-opus';
const homes = [];
after(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));

const own = { pid: 4242, group: 4242, started: BEGAN + 1, command: 'worker' };
/** A job record in the unit's folder, and its last word when it wrote one. */
function record(folder, label, exit) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, label + '.job.json'), JSON.stringify({ label, state: 'running', started: AT, pid: 4242, mark: 'm-1', started_ts: BEGAN + 1 }));
  if (exit) writeFileSync(join(folder, label + '.exit'), exit + ' ' + (BEGAN + 600) + '\n');
}

async function overview({ claim = {}, job = true, exit = null, programs = [], ledger = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'claim-')); homes.push(root);
  cpSync(FIX, root, { recursive: true });
  const flow = JSON.parse(readFileSync(join(root, 'flows', RUN + '.json'), 'utf8'));
  const token = flow.steps.build_look_at_this.dispatchToken ??= 'issue-2';
  writeFileSync(join(root, 'flows', RUN + '.json'), JSON.stringify(flow));
  const file = join(root, 'claims', WAVE + '.json');
  const claims = JSON.parse(readFileSync(file, 'utf8'));
  claims.claims.build_look_at_this = { unit: UNIT, token, status: 'launched', label: JOB, at: AT, ...claim };
  writeFileSync(file, JSON.stringify(claims));
  if (job) record(join(root, 'ops', 'units', UNIT), JOB, exit);
  const warnings = [];
  const src = await readEffortsSources({ opsRoot: join(root, 'ops'), targetRoot: join(root, 'target'), stratumRoot: join(root, 'flows'), claimsDir: join(root, 'claims'),
    ownerQueueFile: join(root, 'ops', 'coordination', 'owner-queue.jsonl'), now: NOW, warn: (w) => warnings.push(w), programs: () => programs, ...(ledger && { ledger }) });
  const wave = buildEfforts(src).efforts.find((e) => e.id === WAVE);
  const piece = wave.pieces.find((p) => p.id === WAVE + '#build_look_at_this');
  return { state: piece.state, text: piece.line.text, wave: wave.line.text, warnings };
}

test('Overview: a step whose job runs is in build, and one that is just being launched too', async () => {
  assert.equal((await overview({ programs: [own] })).state, 'moving');
  assert.equal((await overview({ job: false, claim: { status: 'launching', label: undefined } })).state, 'moving');
});

for (const [name, exit, words] of [['a person stopped', 'stopped', 'stopped by a person'], ['failed', '1', 'ended with an error'], ['died without a word', null, 'ended without a result']]) {
  test('Overview: a step whose job ' + name + ' is held, in words, and is not called in build', async () => {
    const got = await overview({ exit });
    assert.equal(got.state, 'held');
    assert.match(got.text, new RegExp('look-opus.*' + words));
    assert.match(got.text, /still taken/);
    assert.doesNotMatch(got.wave, /moving/);
  });
}

test('Overview: a step whose job ended well waits to be taken over', async () => {
  const got = await overview({ exit: '0' });
  assert.equal(got.state, 'wait');
  assert.match(got.text, /look-opus.*ended.*result is not taken over/);
});

test('Overview: a step that is marked launched but of which no job is known is not called in build', async () => {
  const got = await overview({ job: false });
  assert.equal(got.state, 'unknown');
  assert.match(got.text, /started at 2026-12-14 01:00 UTC, no sign of its job look-opus, and the step is still taken/);
  assert.doesNotMatch(got.text + got.wave, /in build|moving/);
  const old = await overview({ exit: '0', claim: { at: '2026-12-14T01:30:00Z', label: 'another-job' } });
  assert.equal(old.state, 'unknown', 'a job that was over before this start is no sign of it');
});

test('Overview: a claim for an earlier hand-out of the step holds nothing', async () => {
  const got = await overview({ job: false, claim: { token: 'an earlier one' } });
  assert.deepEqual([got.state, /ready to start/.test(got.text)], ['next', true]);
});

test('Overview: a program list that cannot be read is said and never read as an end', async () => {
  const got = await overview({ programs: null });
  assert.equal(got.state, 'moving');
  assert.match(got.warnings.join('\n'), /program list of this computer cannot be read/);
});

test('Overview: a unit the ledger names, with no verdict yet, is worked on only while its job is not over', async () => {
  const root = mkdtempSync(join(tmpdir(), 'claim-unit-')); homes.push(root);
  const day = '2026-12-14';  mkdirSync(join(root, 'target', '.compose', 'data', 'ledger-records'), { recursive: true });
  cpSync(join(FIX, 'target'), join(root, 'target'), { recursive: true });
  const src = await readEffortsSources({ opsRoot: join(root, 'ops'), targetRoot: join(root, 'target'), stratumRoot: root, claimsDir: root, ownerQueueFile: join(root, 'none'), now: NOW, warn: () => {} });
  const of = (jobEnd) => buildEfforts({ ...src, ledger: [{ id: 'r1', at: AT, day, by: 'x', text: 'SOLO-1 started' }], units: [{ id: 'SOLO-1', title: 'Solo', verdict: null, ...(jobEnd && { jobEnd: { end: jobEnd } }) }] })
    .efforts.find((e) => e.pieces.some((p) => p.id === 'SOLO-1')).pieces[0];
  assert.equal(of(null).state, 'moving');
  for (const [end, state, words] of [['stopped', 'held', /stopped by a person/], ['failed', 'held', /ended with an error/], ['lost', 'held', /ended without a result/], ['ended', 'wait', /its last job ended, no VERDICT yet/]]) {
    assert.equal(of(end).state, state); assert.match(of(end).line.text, words);
  }
});

async function initiatives({ exit = null, programs = [], sail = false, job = true, claim = {}, away = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'claim-paths-')); homes.push(home);
  const { env, paths } = buildWorld(home, readWorld());
  if (sail) record(join(home, 'ops/units/SAIL-1'), 'sail-build', exit);
  else {
    if (job) record(join(home, 'ops/units/OVEN-1'), 'oven-job', exit);
    if (away) writeFileSync(join(home, 'ops/units/OVEN-1/oven-job.job.json'), JSON.stringify({ label: 'oven-job', state: 'running', started: AT, started_ts: BEGAN + 1, pid: 4242, away: true }));
    const file = join(home, '.claude/session-state/wave-claims/MILL-WAVE-1.json');
    const claims = JSON.parse(readFileSync(file, 'utf8')); Object.assign(claims.claims.build_oven, { at: AT, status: 'launched', ...claim }); writeFileSync(file, JSON.stringify(claims));
  }
  return loadInitiativePaths({ paths: paths(), env, log: () => {}, programs: () => programs });
}

test('Initiatives: a plan step whose job runs is under way; one whose job is over is not, and says why it cannot start', async () => {
  const busy = await initiatives({ programs: [own] });
  assert.ok(busy.running.includes('OVEN-1'));
  for (const [exit, words] of [['stopped', 'stopped by a person'], ['1', 'ended with an error'], [null, 'ended without a result'], ['0', 'ended']]) {
    const doc = await initiatives({ exit });
    const oven = doc.entries['OVEN-1'];
    assert.ok(!doc.running.includes('OVEN-1'), words);
    assert.equal(oven.start.answer, 'blocked', words);
    assert.match(oven.start.reasons.map((r) => r.text).join(' '), new RegExp('MILL-WAVE-1 build_oven.*oven-job.*' + words + '.*still taken'));
  }
});

test('Initiatives: a plan step that is marked launched but of which no job is known is not under way', async () => {
  const doc = await initiatives({ job: false });
  assert.ok(!doc.running.includes('OVEN-1'));
  assert.match(doc.entries['OVEN-1'].start.reasons.map((r) => r.text).join(' '), /MILL-WAVE-1 build_oven.*no sign of its job oven-job.*still taken/);
});

test('Initiatives: the record of a job says "running" for ever, so its end is read from the job', async () => {
  assert.ok((await initiatives({ sail: true, programs: [own] })).running.includes('SAIL-1'));
  for (const exit of ['stopped', '1', '0', null]) {
    const doc = await initiatives({ sail: true, exit });
    assert.ok(!doc.running.includes('SAIL-1'), 'exit ' + exit);
  }
});

test('Initiatives: a plan step says RUNNING only when the program of its job was found', async () => {
  const words = (doc) => { const e = doc.entries['OVEN-1']; return [e.plan.state, ...doc.stale.filter((t) => t.startsWith('OVEN-1')), ...e.start.reasons.map((r) => r.text)].join(' | '); };
  const found = await initiatives({ programs: [own] });
  assert.equal(found.entries['OVEN-1'].plan.state, 'RUNNING oven-job');
  const unseen = [
    ['only being launched, no job yet', { job: false, claim: { status: 'launching' } }],
    ['its job runs on another computer', { away: true }],
    ['the program list cannot be read', { programs: null }],
    ['only an older job of the unit is alive', { programs: [own], claim: { status: 'launching', at: '2026-12-14T03:00:00Z', label: 'another-job' } }],
  ];
  for (const [name, given] of unseen) {
    const doc = await initiatives(given);
    assert.doesNotMatch(words(doc), /RUNNING/, name);
    assert.match(doc.entries['OVEN-1'].plan.state, /^recorded as running \S+, not checked$/, name);
    assert.ok(doc.running.includes('OVEN-1'), name + ': its files stay taken, as before');
  }
});
