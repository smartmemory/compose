// not tree-wide: asks Git only in repositories it makes itself
/**
 * initiative-paths-ownership.test.js (COMP-INITIATIVE-PATHS fix r2, H2): a build plan step counts only for the project it
 * belongs to. Two invented projects use one unit code; nothing reads a live store.
 */
import './helpers/git-env-scrub.js';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadInitiativePaths } from '../lib/initiative-paths.js';
import { configProblems } from '../lib/initiative-paths-sources.js';
import { buildWorld, git, readWorld } from './fixtures/initiative-paths/build-world.js';

const CONFIG = 'ops/status/initiative-graph.json';
const homes = [];
after(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));

/** One more plan on the machine: `unit` DONE, then `next` behind an unpassed gate. `file` = where the plan file lives. */
function withPlan(file, { unit = 'CRANE-1', next = 'CUSTOMS-1', edit = () => {} } = {}) {
  const world = readWorld();
  world.home['.claude/session-state/wave-claims/FAR-WAVE-1.json'] = { wave: 'FAR-WAVE-1', run_id: 'far-run-00001', claims: {}, ...(file ? { wave_file: file } : {}) };
  if (file) world.home[file.slice(2)] = 'flows: {}\n';
  world.home['.stratum/ts/flows/far-run-00001.json'] = {
    status: 'running', steps: { build_a: { status: 'succeeded' }, ok: { status: 'waiting' }, build_b: { status: 'pending' } },
    spec: { flows: { entry: 'far', far: { steps: [
      { id: 'build_a', do: 'BUILD unit=' + unit + ' brief=units/' + unit + '/far-brief.md' }, { id: 'ok', gate: 'owner' },
      { id: 'build_b', do: 'BUILD unit=' + next + ' brief=units/' + next + '/brief.md', after: ['build_a', 'ok'] },
    ] } } },
  };
  edit(world, world.home[CONFIG]);
  return world;
}

async function read(world, prepare = () => {}) {
  const home = mkdtempSync(join(tmpdir(), 'initiative-own-')); homes.push(home);
  const { env, paths } = buildWorld(home, world);
  prepare(home);
  const said = [];
  return { doc: await loadInitiativePaths({ paths: paths(), env, log: (l) => said.push(l) }), said, home };
}

test('a DONE step of another project with the same unit code does not clear the local wait', async () => {
  const { doc, said } = await read(withPlan('~/elsewhere/units/FAR-WAVE-1/wave.stratum.yaml'));
  assert.equal(doc.entries['CRANE-1'].plan, null);
  assert.equal(doc.entries['CRANE-1'].done, false);
  assert.ok(doc.entries['FERRY-1'].waits.includes('CRANE-1'), 'the dependent still waits');
  assert.equal(doc.entries['CUSTOMS-1'].plan, null, 'the gate and order of the foreign plan are not applied');
  assert.ok(!doc.blockers.some((b) => /FAR-WAVE-1/.test(b.what)));
  assert.ok(doc.problems.includes('CRANE-1: plan FAR-WAVE-1 step build_a belongs to another project. Its state, order, gates and brief are not used.'), doc.problems.join('\n'));
  assert.ok(said.some((l) => /WARNING build plans: CRANE-1: plan FAR-WAVE-1/.test(l)));
  assert.equal(doc.complete, true, 'a readable plan of another project is not a missing source');
  assert.ok(doc.entries['CRANE-1'] && doc.entries['CUSTOMS-1'], 'every entry of the project stays');
});

test('a folder whose name starts the same, or a project of the same name elsewhere, is another project', async () => {
  for (const file of ['~/ops-two/units/FAR-WAVE-1/wave.stratum.yaml', '~/elsewhere/ops/units/FAR-WAVE-1/wave.stratum.yaml', '~/ops/units/nested/units/FAR-WAVE-1/wave.stratum.yaml']) {
    assert.equal((await read(withPlan(file))).doc.entries['CRANE-1'].plan, null, file);
  }
});

test('an intentional shared graph applies: the config folder holds the plans, or the source owns the plan, or the config lists it', async () => {
  const home = (await read(withPlan('~/ops/units/FAR-WAVE-1/wave.stratum.yaml'))).doc;
  assert.equal(home.entries['CRANE-1'].plan?.state, 'DONE');
  assert.ok(!home.entries['FERRY-1'].waits.includes('CRANE-1'));
  assert.ok(home.entries['CUSTOMS-1'].waits.some((w) => /plan gate FAR-WAVE-1\/ok/.test(w)), 'its gate holds the start');
  assert.equal((await read(withPlan('~/work/alpha/units/FAR-WAVE-1/wave.stratum.yaml'))).doc.entries['CRANE-1'].plan?.state, 'DONE');
  const listed = withPlan('~/elsewhere/units/FAR-WAVE-1/wave.stratum.yaml', { edit: (_, cfg) => { cfg.plans = [{ wave: 'FAR-WAVE-1' }]; } });
  assert.equal((await read(listed)).doc.entries['CRANE-1'].plan?.state, 'DONE');
});

test('a plan file in a worktree of the config repository is the same project', async () => {
  const world = withPlan(null);
  const { doc } = await read(world, (home) => {
    const ops = join(home, 'ops');
    git(ops, 'init', '-q', '-b', 'main'); git(ops, 'add', '-A'); git(ops, 'commit', '-qm', 'ops');
    git(ops, 'worktree', 'add', '-q', join(home, 'tree'), '-b', 'side');
    mkdirSync(join(home, 'tree/units/FAR-WAVE-1'), { recursive: true });
    writeFileSync(join(home, '.claude/session-state/wave-claims/FAR-WAVE-1.json'), JSON.stringify({ wave: 'FAR-WAVE-1', run_id: 'far-run-00001', claims: {}, wave_file: join(realpathSync(home), 'tree/units/FAR-WAVE-1/wave.stratum.yaml') }));
  });
  assert.equal(doc.entries['CRANE-1'].plan?.state, 'DONE');
});

test('a code two sources record is named, and a plan that does not say which one is not applied', async () => {
  const { doc } = await read(withPlan('~/ops/units/FAR-WAVE-1/wave.stratum.yaml', { unit: 'DOCK-1' }));
  assert.ok(doc.problems.includes('DOCK-1: recorded in alpha and beta. The alpha record is used.'));
  assert.ok(doc.problems.some((p) => /^DOCK-1: plan FAR-WAVE-1 step build_a does not say which record it builds \(alpha, beta\)/.test(p)));
  assert.equal(doc.entries['DOCK-1'].plan, null);
  assert.ok(doc.entries['FERRY-1'].waits.includes('DOCK-1'));
  assert.equal(doc.entries['DOCK-1'].start.answer, 'not_confirmed');
  assert.match(doc.entries['DOCK-1'].start.reasons.map((r) => r.text).join(), /not proven to be this project's/);
  const named = (source) => withPlan('~/ops/units/FAR-WAVE-1/wave.stratum.yaml', { unit: 'DOCK-1', edit: (_, cfg) => { cfg.plans = [{ wave: 'FAR-WAVE-1', source }]; } });
  assert.equal((await read(named('alpha'))).doc.entries['DOCK-1'].plan?.state, 'DONE');
  const other = (await read(named('beta'))).doc;
  assert.equal(other.entries['DOCK-1'].plan, null);
  assert.ok(other.problems.some((p) => /belongs to beta, and the alpha record is used/.test(p)));
});

const FAR = 'wave.stratum.yaml';
const beside = (world, cfg) => { cfg.sources[1].name = cfg.sources[0].name; }; // two repositories under one name

test('two sources of one name stay two sources: a plan in the other one is not applied, and the page says which is which', async () => {
  const { doc } = await read(withPlan('~/work/beta/units/FAR-WAVE-1/' + FAR, { edit: beside }));
  assert.equal(doc.entries['CRANE-1'].plan, null);
  assert.ok(doc.entries['FERRY-1'].waits.includes('CRANE-1'), 'the dependent still waits');
  assert.ok(doc.problems.includes('CRANE-1: plan FAR-WAVE-1 step build_a belongs to alpha (~/work/beta), and the alpha (~/work/alpha) record is used. Its state, order, gates and brief are not used.'), doc.problems.join('\n'));
  assert.ok(doc.problems.includes('DOCK-1: recorded in alpha (~/work/alpha) and alpha (~/work/beta). The alpha (~/work/alpha) record is used.'));
  const own = (await read(withPlan('~/work/alpha/units/FAR-WAVE-1/' + FAR, { edit: beside }))).doc;
  assert.equal(own.entries['CRANE-1'].plan?.state, 'DONE', 'the plan beside the record used still applies');
});

test('a listed plan whose source name fits two sources is not applied and is listed as a problem', async () => {
  const { doc } = await read(withPlan('~/elsewhere/units/FAR-WAVE-1/' + FAR, { edit: (w, cfg) => { beside(w, cfg); cfg.plans = [{ wave: 'FAR-WAVE-1', source: 'alpha' }]; } }));
  assert.equal(doc.entries['CRANE-1'].plan, null);
  assert.ok(doc.entries['FERRY-1'].waits.includes('CRANE-1'));
  assert.ok(doc.problems.includes('CRANE-1: plan FAR-WAVE-1 step build_a does not say which source it belongs to (2 sources are named alpha). Its state, order, gates and brief are not used.'), doc.problems.join('\n'));
  assert.match(doc.entries['CRANE-1'].start.reasons.map((r) => r.text).join(), /not proven to be this project's/);
});

/** DOCK-1 is recorded twice, so a plan in the config folder is not applied to it; `next` comes after it in the same plan. */
const afterRejected = (edit = () => {}) => withPlan('~/ops/units/FAR-WAVE-1/' + FAR, { unit: 'DOCK-1', next: 'QUAY-1', edit: (world, cfg) => {
  cfg.unproven = [];
  const steps = world.home['.stratum/ts/flows/far-run-00001.json'].spec.flows.far.steps;
  steps[2].after = ['build_a'];
  edit(world, steps);
} });
const LOST = 'QUAY-1: plan FAR-WAVE-1 step build_b comes after DOCK-1 (step build_a), which is not applied. That order is not drawn and is not confirmed.';

test('a step after one that is not applied gets no link to it, stays visible and is not confirmed to start', async () => {
  const { doc, said } = await read(afterRejected());
  const next = doc.entries['QUAY-1'];
  assert.equal(doc.entries['DOCK-1'].plan, null);
  assert.equal(next.plan?.wave, 'FAR-WAVE-1', 'its own plan step still applies');
  assert.ok(!next.waits.includes('DOCK-1') && doc.trees.every((t) => !t.edges.some((e) => e.from === 'DOCK-1' && e.to === 'QUAY-1')), 'no link is drawn');
  assert.ok(doc.problems.includes(LOST), doc.problems.join('\n'));
  assert.ok(said.some((l) => l.includes(LOST.slice(0, -1))));
  assert.equal(next.start.answer, 'not_confirmed');
  assert.ok(next.start.reasons.some((r) => r.text === LOST));
  for (const other of ['DOCK-1', 'CRANE-1', 'ROPE-1']) {
    assert.equal(doc.pairs.find((p) => [p.a, p.b].sort().join() === [other, 'QUAY-1'].sort().join())?.verdict, 'not_confirmed', other);
  }
  assert.ok(!doc.together.sets.flat().includes('QUAY-1'));
  assert.equal(doc.complete, true, 'every input was read');
});

test('the judgment does not depend on step order, and a gate beside the lost step still holds the start', async () => {
  const { doc } = await read(afterRejected((_, steps) => { steps[2].after = ['build_a', 'ok']; steps.reverse(); }));
  assert.ok(doc.problems.includes(LOST));
  assert.deepEqual(doc.entries['QUAY-1'].waits.filter((w) => /plan gate|DOCK-1/.test(w)).length, 1);
  assert.ok(doc.entries['QUAY-1'].waits.some((w) => /plan gate FAR-WAVE-1\/ok/.test(w)));
});

test('a recorded link is kept when the plan order between its ends runs through a step that is not applied', async () => {
  const { doc } = await read(afterRejected((world, steps) => {
    steps.unshift({ id: 'first', do: 'BUILD unit=CRANE-1 brief=units/CRANE-1/brief.md' }); steps[1].after = ['first'];
    world.repos['work/alpha'].main['docs/features/QUAY-1/feature.json'].depends_on = ['CRANE-1'];
  }));
  assert.ok(doc.entries['QUAY-1'].waits.includes('CRANE-1'));
  assert.ok(!(doc.disputed ?? []).some((d) => d.to === 'QUAY-1'));
});

test('a claim that does not record its plan file is not applied, and says so', async () => {
  const { doc } = await read(withPlan(null));
  assert.equal(doc.entries['CRANE-1'].plan, null);
  assert.ok(doc.problems.some((p) => /^CRANE-1: plan FAR-WAVE-1 step build_a does not say which project it belongs to/.test(p)));
});

test('a brief named by a plan is read beside that plan, not from the config folder', async () => {
  const world = withPlan('~/work/alpha/units/FAR-WAVE-1/wave.stratum.yaml', { unit: 'PIER-1', edit: (w) => { w.home['work/alpha/units/PIER-1/far-brief.md'] = '# b\n\n## Files\n- `compose/src/far.js`\n'; } });
  world.home['.stratum/ts/flows/far-run-00001.json'].steps.build_a.status = 'ready';
  assert.deepEqual((await read(world)).doc.entries['PIER-1'].scope.files, ['compose/src/far.js']);
});

test('"plans" rows are checked', () => {
  const cfg = { sources: [{ name: 'alpha', repo: 'a' }], trees: [] };
  assert.deepEqual(configProblems({ ...cfg, plans: [{ wave: 'W-1' }, { wave: 'W-2', source: 'alpha' }] }), []);
  assert.match(configProblems({ ...cfg, plans: [{ wave: 'W-1', source: 'gamma' }] }).join(), /"plans" rows need a wave/);
});
