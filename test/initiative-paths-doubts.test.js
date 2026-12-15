/**
 * initiative-paths-doubts.test.js (COMP-INITIATIVE-PATHS fix r2, M1): a suspected link stays undrawn, and the pair it may join
 * is not confirmed and in no group. Invented work in an mkdtemp folder; nothing reads a live store.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadInitiativePaths } from '../lib/initiative-paths.js';
import { buildWorld, readWorld } from './fixtures/initiative-paths/build-world.js';

const CONFIG = 'ops/status/initiative-graph.json';
const homes = [];
after(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));

async function read(edit = () => {}) {
  const home = mkdtempSync(join(tmpdir(), 'initiative-doubt-')); homes.push(home);
  const world = readWorld(); edit(world, world.home[CONFIG]);
  const { env, paths } = buildWorld(home, world);
  return loadInitiativePaths({ paths: paths(), env, log: () => {} });
}
const pair = (doc, a, b) => doc.pairs.find((p) => [p.a, p.b].sort().join() === [a, b].sort().join());
const grouped = (doc, a, b) => doc.together.sets.some((s) => s.includes(a) && s.includes(b));
const guess = (dependent, prerequisite) => ({ dependent, prerequisite, why: 'a hunch' });

test('an unproven link is not drawn, its pair is not confirmed and in no group', async () => {
  const doc = await read((_, cfg) => { cfg.unproven = [guess('HELD-1', 'SACK-1 (the whole sack)')]; });
  assert.ok(doc.trees.every((t) => !t.edges.some((e) => e.from === 'SACK-1' && e.to === 'HELD-1')));
  assert.equal(pair(doc, 'HELD-1', 'SACK-1').verdict, 'not_confirmed');
  assert.equal(pair(doc, 'HELD-1', 'SACK-1').why, 'HELD-1 may wait on SACK-1 (the whole sack), which is not proven: a hunch.');
  assert.ok(!grouped(doc, 'HELD-1', 'SACK-1'));
  assert.deepEqual(doc.together.unconfirmed.map((p) => [p.a, p.b]), [['HELD-1', 'SACK-1']]);
});

test('other pairs keep their answer: independent in one initiative, no recorded link across two', async () => {
  const doc = await read((_, cfg) => { cfg.unproven = [guess('HELD-1', 'SACK-1')]; });
  assert.equal(pair(doc, 'CRANE-1', 'DOCK-1').verdict, 'independent');
  assert.equal(pair(doc, 'DOCK-1', 'SACK-1').verdict, 'no_recorded_link');
  assert.ok(grouped(doc, 'CRANE-1', 'DOCK-1') && grouped(doc, 'CRANE-1', 'HELD-1'));
});

test('a guess about an umbrella reaches its parts and what they wait on, shown in a tree or not', async () => {
  const doc = await read((world, cfg) => {
    world.repos['work/alpha'].main['docs/features/TOOL-CHILD-1/feature.json'].depends_on = ['DOCK-1'];
    cfg.unproven = [guess('CRANE-1', 'TOOL-1 (whole umbrella)')];
  });
  assert.equal(doc.entries['TOOL-CHILD-1'], undefined, 'the part is in no tree');
  assert.equal(pair(doc, 'CRANE-1', 'DOCK-1').verdict, 'not_confirmed');
  assert.ok(!grouped(doc, 'CRANE-1', 'DOCK-1'));
});

test('finished work joins nothing, and a guess that names no record is said', async () => {
  const doc = await read((_, cfg) => { cfg.unproven = [guess('HELD-1', 'LAMP-1'), guess('HELD-1', 'the old wall')]; });
  assert.deepEqual(doc.together.unconfirmed, []);
  assert.ok(doc.problems.includes('Unproven link: HELD-1 may wait on the old wall. One end names no record, so no pair of steps is held back by it.'));
});

test('when a guess is why no group is left, the reason says so and not that every pair shares a file', async () => {
  const doc = await read((world, cfg) => {
    for (const c of ['CRANE-1', 'DOCK-1', 'QUAY-1', 'ROPE-1', 'WICK-1', 'SILT-1']) world.repos['work/alpha'].main['docs/features/' + c + '/feature.json'].status = 'PARKED';
    cfg.unproven = [guess('HELD-1', 'SACK-1')];
  });
  assert.deepEqual([doc.together.candidates, doc.together.sets, doc.together.reason], [['HELD-1', 'SACK-1'], [], 'no_pair_confirmed']);
});

test('a step whose plan is not proven to be this project\'s has unknown links, so no pair with it is confirmed', async () => {
  const doc = await read((world, cfg) => {
    cfg.unproven = [];
    world.home['.claude/session-state/wave-claims/FAR-WAVE-1.json'] = { wave: 'FAR-WAVE-1', run_id: 'far-run-00001', claims: {} };
    world.home['.stratum/ts/flows/far-run-00001.json'] = {
      status: 'running', steps: { a: { status: 'pending' } },
      spec: { flows: { entry: 'far', far: { steps: [{ id: 'a', do: 'BUILD unit=CRANE-1 brief=units/CRANE-1/brief.md' }] } } },
    };
  });
  assert.match(pair(doc, 'CRANE-1', 'DOCK-1').why, /^Plan FAR-WAVE-1 names CRANE-1 and is not proven to be this project's/);
  assert.ok(!doc.together.sets.flat().includes('CRANE-1'));
  assert.ok(grouped(doc, 'DOCK-1', 'HELD-1'));
});
