/**
 * initiative-paths-work.test.js: `compose initiative-paths --json` keeps a checked job, an old result and a job nobody
 * could check apart. Disposable sample project; the only live job is a process this test starts and ends.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitSync } from './helpers/git-sandbox.js';
import { preparePlanProject } from './helpers/v21-plan-paths-project.js';

const CLI = join(import.meta.dirname, '../bin/compose.js');
const CODE = 'EXPORT-STORE-1';

function project(change) {
  const root = mkdtempSync(join(tmpdir(), 'initiative-work-'));
  preparePlanProject(root);
  change?.(root);
  return root;
}
const editJson = (root, name, change) => {
  const file = join(root, name); const value = JSON.parse(readFileSync(file, 'utf8'));
  change(value); writeFileSync(file, JSON.stringify(value, null, 2));
};
const withJob = (record) => (root) => {
  editJson(root, '.compose/initiative-graph.json', (v) => { v.active_work = [{ entry: CODE, job: 'store-build', what: 'building the store' }]; });
  mkdirSync(join(root, 'units', CODE), { recursive: true });
  writeFileSync(join(root, 'units', CODE, 'store-build.job.json'), JSON.stringify(record));
};
function read(root) {
  const env = { PATH: process.env.PATH, HOME: root, COMPOSE_TARGET: root };
  return JSON.parse(execFileSync(process.execPath, [CLI, 'initiative-paths', '--json'], { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
}
function entryFor(change) {
  const root = project(change);
  try { return read(root).entries[CODE]; } finally { rmSync(root, { recursive: true, force: true }); }
}
const RUNNING = { state: 'running', started: '2026-12-30T02:00:00Z' };

test('a job whose program is found is checked as running', async () => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'ignore' });
  const gone = new Promise((done) => child.once('exit', done));
  try {
    const e = entryFor(withJob({ ...RUNNING, pid: child.pid, started_ts: Date.now() / 1000 }));
    assert.equal(e.job.check, 'verified');
    assert.match(e.state, /^under way: building the store \(job store-build running since /);
  } finally { child.kill(); await gone; }
});

test('a job whose program is gone is an old result, not a running one', async () => {
  const child = spawn(process.execPath, ['-e', ''], { detached: true, stdio: 'ignore' });
  await new Promise((done) => child.once('exit', done));
  const e = entryFor(withJob({ ...RUNNING, pid: child.pid, started_ts: Date.now() / 1000 }));
  assert.equal(e.job.check, 'old');
  assert.doesNotMatch(e.state, /running since/);
});

test('a finished job record is an old result', () => {
  assert.equal(entryFor(withJob({ state: 'done' })).job.check, 'old');
});

test('a job record that names no program could not be checked, and says only what is recorded', () => {
  const e = entryFor(withJob(RUNNING));
  assert.equal(e.job.check, 'unavailable');
  assert.match(e.state, /job store-build recorded as running since /);
});

test('a code that two sources record is never claimed as checked', async () => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'ignore' });
  const gone = new Promise((done) => child.once('exit', done));
  const other = project();
  try {
    const e = entryFor((root) => {
      withJob({ ...RUNNING, pid: child.pid, started_ts: Date.now() / 1000 })(root);
      editJson(root, '.compose/initiative-graph.json', (v) => { v.sources.push({ name: 'other', repo: other, refs: ['main'] }); });
    });
    assert.equal(e.job.check, 'unavailable');
  } finally { child.kill(); await gone; rmSync(other, { recursive: true, force: true }); }
});

const QUEUE = 'ops/queues/product-units.json';
const holdsOf = (e) => e.holds.map((h) => h.from);

test('a held queue unit of an IN_PROGRESS record shows as a queue hold, beside a checked job', async () => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'ignore' });
  const gone = new Promise((done) => child.once('exit', done));
  try {
    const e = entryFor(withJob({ ...RUNNING, pid: child.pid, started_ts: Date.now() / 1000 }));
    assert.deepEqual([e.status, e.job.check, holdsOf(e), e.holdGap], ['IN_PROGRESS', 'verified', ['queue'], null]);
    assert.match(e.holds[0].text, /EXPORT-STORE-1.*state=held/);
  } finally { child.kill(); await gone; }
});

test('no work list, no queue hold claimed', () => {
  const e = entryFor((root) => rmSync(join(root, QUEUE)));
  assert.deepEqual([holdsOf(e), e.holdGap], [[], null]);
});

test('a config hold and a blocked record are each named by where they are recorded', () => {
  const config = entryFor((root) => {
    rmSync(join(root, QUEUE));
    editJson(root, '.compose/initiative-graph.json', (v) => { v.holds = [{ entry: CODE, what: 'Region list', quote: 'wait for the region list', evidence: 'note' }]; });
  });
  assert.deepEqual(holdsOf(config), ['config']);
  const record = entryFor((root) => {
    rmSync(join(root, QUEUE));
    editJson(root, 'docs/features/EXPORT-STORE-1/feature.json', (v) => { v.status = 'BLOCKED'; });
    gitSync(root, ['-c', 'user.name=Sample', '-c', 'user.email=sample@example.invalid', 'commit', '-qam', 'blocked']);
  });
  assert.deepEqual(holdsOf(record), ['record']);
});

test('completed work carries no queue hold', () => {
  const e = entryFor((root) => {
    editJson(root, 'docs/features/EXPORT-STORE-1/feature.json', (v) => { v.status = 'COMPLETE'; });
    gitSync(root, ['-c', 'user.name=Sample', '-c', 'user.email=sample@example.invalid', 'commit', '-qam', 'done']);
  });
  assert.deepEqual([e.done, holdsOf(e)], [true, []]);
});

test('a same-code item in two projects, disagreeing lists and an unreadable list are unavailable, not holds', () => {
  const other = project();
  try {
    const two = entryFor((root) => editJson(root, '.compose/initiative-graph.json', (v) => { v.sources.push({ name: 'other', repo: other, refs: ['main'] }); }));
    assert.deepEqual(holdsOf(two), []);
    assert.match(two.holdGap, /More than one source records EXPORT-STORE-1/);
  } finally { rmSync(other, { recursive: true, force: true }); }
  const split = entryFor((root) => writeFileSync(join(root, 'ops/queues/other-units.json'), JSON.stringify({ units: { [CODE]: { state: 'filed' } } })));
  assert.deepEqual(holdsOf(split), []);
  assert.match(split.holdGap, /disagree/);
  const broken = entryFor((root) => writeFileSync(join(root, QUEUE), 'not json'));
  assert.deepEqual(holdsOf(broken), []);
  assert.match(broken.holdGap, /could not be read/);
});

test('a config hold for a later slice, or one that does not block a start, is not shown as a hold', () => {
  const e = entryFor((root) => {
    rmSync(join(root, QUEUE));
    editJson(root, '.compose/initiative-graph.json', (v) => {
      v.holds = [{ entry: CODE, what: 'Later', quote: 'not yet', evidence: 'note', before: '2' }, { entry: CODE, what: 'Note', quote: 'fyi', evidence: 'note', blocks_start: false }];
    });
  });
  assert.deepEqual(holdsOf(e), []);
});
