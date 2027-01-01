/**
 * initiative-paths-occupancy.test.js (COMP-INITIATIVE-PATHS fix r2, M2 and M3): running work keeps its files while its record is
 * in conflict, and a local edit is found at any depth of features folder. Invented work in an mkdtemp folder.
 */
import './helpers/git-env-scrub.js';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadInitiativePaths } from '../lib/initiative-paths.js';
import { lanesOf } from '../src/overview/initiativePick.js';
import { buildWorld, git, put, readWorld } from './fixtures/initiative-paths/build-world.js';

const CONFIG = 'ops/status/initiative-graph.json';
const homes = [];
after(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));

async function read(edit) {
  const home = mkdtempSync(join(tmpdir(), 'initiative-busy-')); homes.push(home);
  const world = readWorld(); edit(world, world.home[CONFIG]);
  const { env, paths } = buildWorld(home, world);
  return loadInitiativePaths({ paths: paths(), env, log: () => {} });
}
const localStatus = (world, repo, code, status) => { world.repos[repo].tree['docs/features/' + code + '/feature.json'] = { ...world.repos[repo].main['docs/features/' + code + '/feature.json'], status }; };
const scope = (cfg, code, ...files) => { cfg.agreed_briefs[code] = { brief: 'x.md', files }; };

// SAIL-1 has a running job in the shared world. A local status edit puts its record in conflict; the job runs on.
test('a conflicted record whose job runs still blocks the same file, and stays in conflict', async () => {
  const doc = await read((world, cfg) => {
    localStatus(world, 'work/alpha', 'SAIL-1', 'PARKED'); scope(cfg, 'SAIL-1', 'compose/src/sail.js'); scope(cfg, 'ROPE-1', 'compose/src/sail.js');
  });
  const sail = doc.entries['SAIL-1'];
  assert.equal(sail.kind, 'conflict');
  assert.match(sail.state, /^conflict: committed PLANNED, local edit PARKED, pending reconciliation; still under way: sewing \(job sail-build recorded as running since /);
  assert.equal(sail.start.answer, 'not_confirmed');
  assert.match(sail.start.reasons.map((r) => r.text).join(' '), /files stay taken.*local edit says PARKED/);
  assert.ok(doc.running.includes('SAIL-1'));
  assert.deepEqual(doc.entries['ROPE-1'].overlaps, [{ code: 'SAIL-1', path: 'compose/src/sail.js' }]);
  assert.equal(doc.entries['ROPE-1'].start.answer, 'blocked');
  assert.ok(!doc.together.candidates.includes('ROPE-1'));
});

test('its unknown file scope stops every group, and the page lists it beside an initiative it is not in', async () => {
  const doc = await read((world) => { localStatus(world, 'work/alpha', 'SAIL-1', 'PARKED'); delete world.home['ops/units/SAIL-1/brief.md']; });
  assert.deepEqual([doc.together.reason, doc.together.sets, doc.together.runningUnknown], ['running_scope_unknown', [], ['SAIL-1']]);
  assert.equal(doc.entries['SACK-1'].start.answer, 'not_confirmed', 'a step of another initiative is held by it too');
  const mill = doc.trees.filter((t) => t.key === 'MILL-1');
  assert.ok(!mill[0].members.includes('SAIL-1'));
  assert.ok(lanesOf(doc, mill, null).other.some((e) => e.code === 'SAIL-1'), 'a filter never hides running work');
});

test('a running plan step keeps its files too; a conflict with nothing running takes none', async () => {
  const doc = await read((world) => { localStatus(world, 'work/beta', 'OVEN-1', 'PARKED'); localStatus(world, 'work/alpha', 'TIDE-1', 'PARKED'); });
  assert.equal(doc.entries['TIDE-1'].state, 'conflict: committed IN_PROGRESS, local edit PARKED, pending reconciliation');
  assert.ok(!doc.running.includes('TIDE-1'));
  assert.match(doc.entries['OVEN-1'].state, /^conflict: .*; still under way: plan MILL-WAVE-1 step build_oven$/);
  assert.ok(doc.running.includes('OVEN-1'));
});

for (const features of ['features', './plan/', 'docs/plan/features']) {
  test('a local edit is found with the features folder at ' + features, async () => {
    const home = mkdtempSync(join(tmpdir(), 'initiative-level-')); homes.push(home);
    const repo = join(home, 'work'); mkdirSync(repo);
    const at = (code) => features + '/' + code + '/feature.json';
    git(repo, 'init', '-q', '-b', 'main');
    put(repo, { [at('A-1')]: { code: 'A-1', status: 'PLANNED' }, [at('B-1')]: { code: 'B-1', status: 'PLANNED' } });
    git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'main'); git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    put(repo, { [at('A-1')]: { code: 'A-1', status: 'PARKED' } });
    put(home, { [CONFIG]: { title: 't', sources: [{ name: 's', repo: '~/work', features }], trees: [{ name: 'T', roots: ['A-1', 'B-1'] }] } });
    const doc = await loadInitiativePaths({ env: { HOME: home, PATH: process.env.PATH }, log: () => {},
      paths: { targetRoot: repo, featuresDir: join(repo, features), opsRoot: join(home, 'ops'), stratumRoot: join(home, 'runs'), claimsDir: join(home, 'claims') } });
    assert.equal(doc.entries['A-1'].kind, 'conflict');
    assert.equal(doc.entries['B-1'].kind, 'open');
    assert.deepEqual(doc.parity.local_edits, [{ code: 'A-1', fields: { status: 'PARKED' } }]);
  });
}
