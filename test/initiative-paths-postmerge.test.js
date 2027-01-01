/**
 * initiative-paths-postmerge.test.js (COMP-INITIATIVE-PATHS post-merge fix, M1-M3): malformed list fields never certify
 * independence, a job state belongs to its entry and job together, and a configured root with no record is named once.
 * Invented work in mkdtemp folders; no live service, no shared store.
 */
import './helpers/git-env-scrub.js';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadInitiativePaths } from '../lib/initiative-paths.js';
import { configProblems, malformedFields, runUnits } from '../lib/initiative-paths-sources.js';
import { lanesOf } from '../src/overview/initiativePick.js';
import { git, put } from './fixtures/initiative-paths/build-world.js';

const CONFIG = 'ops/status/initiative-graph.json';
const homes = [];
after(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));

/** One repo of records, one ops config, optional job records: {entry: {job: state}}. */
async function read(records, cfg = {}, jobs = {}) {
  const home = mkdtempSync(join(tmpdir(), 'initiative-pm-')); homes.push(home);
  const repo = join(home, 'work'); mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  put(repo, Object.fromEntries(Object.entries(records).map(([code, r]) => ['features/' + code + '/feature.json', { code, ...r }])));
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'main'); git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const files = {};
  for (const [entry, byJob] of Object.entries(jobs)) for (const [job, state] of Object.entries(byJob)) files['ops/units/' + entry + '/' + job + '.job.json'] = { state, started: '2026-12-16T00:00:00Z' };
  put(home, { ...files, [CONFIG]: { title: 't', sources: [{ name: 's', repo: '~/work', features: 'features' }], repo_prefixes: ['work'], trees: [{ name: 'T', roots: Object.keys(records) }], ...cfg } });
  return loadInitiativePaths({ env: { HOME: home, PATH: process.env.PATH }, log: () => {},
    paths: { targetRoot: repo, featuresDir: join(repo, 'features'), opsRoot: join(home, 'ops'), stratumRoot: join(home, 'runs'), claimsDir: join(home, 'claims') } });
}
const pair = (doc, a, b) => doc.pairs.find((p) => [p.a, p.b].sort().join() === [a, b].sort().join());
const said = (doc) => doc.warnings.map((w) => w.what);

// ---- M3. A malformed list field never reads as "no links" ------------------------------------------------------------
test('a clean two-entry world is complete and its pair independent (the control)', async () => {
  const doc = await read({ 'A-1': { status: 'PLANNED' }, 'B-1': { status: 'PLANNED' } });
  assert.equal(doc.complete, true, JSON.stringify(doc.warnings));
  assert.equal(pair(doc, 'A-1', 'B-1').verdict, 'independent');
});

test('depends_on as a bare string is named, the reading is incomplete, and the pair and the start are not confirmed', async () => {
  const doc = await read({ 'A-1': { status: 'PLANNED', depends_on: 'B-1' }, 'B-1': { status: 'PLANNED' } });
  assert.equal(doc.complete, false);
  assert.ok(said(doc).includes('depends_on of A-1 is malformed (not a list of codes)'), said(doc).join(' | '));
  assert.equal(pair(doc, 'A-1', 'B-1').verdict, 'not_confirmed');
  assert.match(pair(doc, 'A-1', 'B-1').why, /The record of A-1 has a malformed depends_on, so its links are not confirmed\./);
  assert.notEqual(doc.entries['A-1'].start.answer, 'candidate');
  assert.ok(doc.entries['A-1'].start.reasons.some((r) => /malformed depends_on/.test(r.text)));
  assert.ok(!doc.together.candidates.includes('A-1'));
});

test('a mixed depends_on keeps its valid code as a wait; a proper list is not malformed', async () => {
  const doc = await read({ 'A-1': { status: 'PLANNED', depends_on: ['B-1', 7, ''] }, 'B-1': { status: 'PLANNED' }, 'C-1': { status: 'PLANNED', depends_on: ['B-1'] } });
  assert.deepEqual(said(doc).filter((w) => /malformed/.test(w)), ['depends_on of A-1 is malformed (not a list of codes)']);
  assert.equal(doc.entries['A-1'].start.answer, 'waiting', 'the valid wait on B-1 is kept');
  assert.equal(doc.entries['C-1'].start.answer, 'waiting');
  assert.ok(!doc.pairs.some((p) => [p.a, p.b].includes('A-1') && p.verdict === 'independent'));
  assert.deepEqual(malformedFields({ depends_on: ['B-1'] }), []);
  assert.deepEqual(malformedFields({ depends_on: null, links: null }), []);
});

test('malformed links are named the same way', async () => {
  const doc = await read({ 'A-1': { status: 'PLANNED', links: 'B-1' }, 'B-1': { status: 'PLANNED', links: [{ kind: 'depends_on' }] } });
  assert.equal(doc.complete, false);
  assert.deepEqual(said(doc).filter((w) => /malformed/.test(w)).sort(), ['links of A-1 is malformed (not a list of codes)', 'links of B-1 is malformed (not a list of codes)']);
  assert.equal(pair(doc, 'A-1', 'B-1').verdict, 'not_confirmed');
  assert.deepEqual(malformedFields({ links: [{ kind: 'related', to: 1 }, { kind: 'depends_on', to_code: 'X-1' }] }), []);
});

test('a plan step whose after is not a list is marked, its string ids kept', () => {
  const run = { spec: { flows: { entry: 'main', main: { steps: [{ id: 'a', do: 'x', after: 'b' }, { id: 'c', do: 'y', after: ['a', 3] }, { id: 'd', do: 'z', after: ['a'] }] } } } };
  const u = runUnits(run, '/');
  assert.deepEqual([u.get('a').badAfter, u.get('a').after], [true, []]);
  assert.deepEqual([u.get('c').badAfter, u.get('c').after], [true, ['a']]);
  assert.deepEqual([u.get('d').badAfter, u.get('d').after], [false, ['a']]);
});

test('config list fields of the wrong shape are refused', () => {
  const cfg = { title: 't', sources: [{ name: 's', repo: '~/work' }], trees: [{ name: 'T', roots: ['A-1'] }] };
  assert.deepEqual(configProblems(cfg), []);
  for (const bad of [{ people: 'ann' }, { people: [{ name: 'ann', entries: 'A-1' }] }, { agreed_briefs: { 'A-1': { brief: 'b.md', files: 'work/a.js' } } },
    { record_problems: 'A-1' }, { repo_prefixes: 'work' }]) assert.ok(configProblems({ ...cfg, ...bad }).length, JSON.stringify(bad));
});

// ---- M1. A job state belongs to its entry and its job together -------------------------------------------------------
const WORK = (order) => order.map((entry) => ({ entry, job: 'build', what: 'building ' + entry, still_open: 'the rest' }));
const RECS = { 'A-1': { status: 'PLANNED' }, 'B-1': { status: 'PLANNED' }, 'C-1': { status: 'PLANNED' } };
const JOBS = { 'A-1': { build: 'running' }, 'B-1': { build: 'finished' } };

for (const order of [['A-1', 'B-1'], ['B-1', 'A-1']]) {
  test('a reused job name keeps each entry its own state, listed ' + order.join(' then '), async () => {
    const files = { 'A-1': { brief: 'a.md', files: ['work/src/a.js'] }, 'C-1': { brief: 'c.md', files: ['work/src/a.js'] } };
    const doc = await read(RECS, { active_work: WORK(order), agreed_briefs: files }, JOBS);
    assert.match(doc.entries['A-1'].state, /^under way: building A-1 \(job build recorded as running since /);
    assert.deepEqual(doc.running, ['A-1']);
    assert.match(doc.entries['B-1'].state, /\(job build finished\)$/);
    assert.ok(doc.entries['B-1'].start.reasons.some((r) => r.text === 'Its job build reads finished while the entry is open.'));
    assert.deepEqual(doc.entries['C-1'].overlaps, [{ code: 'A-1', path: 'work/src/a.js' }], 'known scope: the running entry holds its files');
  });
}

test('the running entry with an unknown scope holds every group, and a filtered view still lists it', async () => {
  const doc = await read(RECS, { active_work: WORK(['B-1', 'A-1']), trees: [{ name: 'T', roots: ['A-1', 'B-1'] }, { name: 'U', roots: ['C-1'] }] }, JOBS);
  assert.deepEqual(doc.together.runningUnknown, ['A-1']);
  const only = doc.trees.filter((t) => !t.members.includes('A-1'));
  assert.ok(only.length);
  assert.ok(lanesOf(doc, only, null).other.some((e) => e.code === 'A-1'), 'a filter never hides running work');
});

// ---- M2. A configured root with no record --------------------------------------------------------------------------
test('each configured root with no record warns once, the reading is incomplete, and the members it has are kept', async () => {
  const doc = await read({ 'A-1': { status: 'PLANNED' } }, { trees: [{ name: 'T', roots: ['A-1', 'GONE-1', 'GONE-2'] }, { name: 'U', roots: ['GONE-1'] }] });
  assert.deepEqual(said(doc).filter((w) => /configured root/.test(w)).sort(), ['GONE-1 is a configured root but has no feature.json record', 'GONE-2 is a configured root but has no feature.json record']);
  assert.equal(doc.complete, false);
  assert.ok(doc.entries['A-1']);
});
