/**
 * initiative-paths.test.js (COMP-INITIATIVE-PATHS): one test per rule of the calculation, on the invented world of
 * test/fixtures/initiative-paths/. Everything is built in an mkdtemp folder; nothing reads a live store.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { commonSteps, loadInitiativePaths, longestPaths, shapeOf, titleOf } from '../lib/initiative-paths.js';
import { buildWorld, incompleteWorld, put, readWorld } from './fixtures/initiative-paths/build-world.js';

const CONFIG = 'ops/status/initiative-graph.json';
const schema = JSON.parse(readFileSync(new URL('../contracts/initiative-paths.schema.json', import.meta.url), 'utf8'));
const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);

const homes = [];
const newHome = () => { const home = mkdtempSync(join(tmpdir(), 'initiative-')); homes.push(home); return home; };
async function readingOf(world = readWorld()) {
  const { env, paths } = buildWorld(newHome(), world);
  const said = [];
  return { doc: await loadInitiativePaths({ paths: paths(), env, log: (l) => said.push(l) }), said };
}
const changed = (edit) => { const world = readWorld(); edit(world, world.home[CONFIG]); return world; };

let doc;
before(async () => { ({ doc } = await readingOf()); });
after(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));

const entry = (code, from = doc) => from.entries[code];
const tree = (key, from = doc) => from.trees.find((t) => t.key === key);
const target = (t, key, from = doc) => tree(t, from).targets.find((x) => x.key === key);
const reasons = (code, from = doc) => entry(code, from).start.reasons.map((r) => r.text).join(' ');

// ---- 1. Contract and records -----------------------------------------------------------------------------------------
test('every reading fits contracts/initiative-paths.schema.json, a partial one too', async () => {
  assert.ok(validate(doc), JSON.stringify(validate.errors));
  const partial = (await readingOf(incompleteWorld())).doc;
  assert.ok(validate(partial), JSON.stringify(validate.errors));
});

test('a plan step state beats the record status, and the disagreement is shown with both sources and times', () => {
  const e = entry('GRIND-1');
  assert.equal(e.status, 'PLANNED');
  assert.ok(e.done && e.stale);
  assert.match(doc.stale.join(), /GRIND-1: record PLANNED \(beta:docs\/features\/GRIND-1\/feature\.json, \S+\); plan MILL-WAVE-1 step build_grind: DONE \(\S+, \S+\)/);
});

test('a committed record beats a local edit, and the local edit is named', () => {
  assert.equal(entry('LAMP-1').status, 'COMPLETE');
  assert.deepEqual(entry('LAMP-1').local.fields, { status: 'PLANNED' });
  assert.deepEqual(entry('WICK-1').waits, [], 'a dependent reads the committed COMPLETE');
  assert.match(reasons('LAMP-1'), /committed record says COMPLETE and a local edit says PLANNED/);
});

test('a parent that exists only in the working tree makes an entry a member', () => {
  assert.ok(tree('HARBOUR-1').members.includes('BOLLARD-1'));
  assert.deepEqual(entry('BOLLARD-1').local.fields, { parent: 'HARBOUR-1' });
  assert.ok(tree('HARBOUR-1').members.includes('NEW-1'), 'an entry not committed yet is read too');
});

test('a record only on a named branch is read, with where it came from', () => {
  assert.equal(entry('HELD-1').record.where, 'held (local branch, not pushed)');
});

// ---- 2. Edges ----------------------------------------------------------------------------------------------------------
test('an edge exists only from a record, a plan or a config link; "related" and a guess draw none', () => {
  const edges = tree('HARBOUR-1').edges.map((e) => e.from + '>' + e.to);
  assert.ok(edges.includes('DOCK-1>FERRY-1') && edges.includes('CRANE-1>FERRY-1') && edges.includes('DOCK-1>NEW-1'));
  assert.ok(!edges.includes('BUOY-1>FERRY-1') && !edges.includes('TIDE-1>BUOY-1'));
  assert.ok(doc.trees.every((t) => t.edges.every((e) => e.origin)), 'every edge says where it is recorded');
  assert.deepEqual(doc.unproven, [{ from: 'TIDE-1', to: 'BUOY-1', why: 'a guess' }, { from: 'SACK-1 (the whole sack)', to: 'HELD-1', why: 'a hunch, nothing recorded' }]);
});

test('a record link that the same wave contradicts is listed as disputed and not drawn', () => {
  assert.deepEqual(doc.disputed.map((e) => [e.from, e.to]), [['BAKE-1', 'SIFT-1']]);
  assert.ok(!tree('MILL-1').edges.some((e) => e.from === 'BAKE-1' && e.to === 'SIFT-1'));
});

test('an unrecorded prerequisite holds the start; one before a later slice does not', () => {
  assert.equal(entry('ANCHOR-1').start.answer, 'waiting');
  assert.match(reasons('ANCHOR-1'), /a chain is bought/);
  assert.equal(entry('ROPE-1').start.answer, 'candidate');
  assert.match(JSON.stringify(entry('ROPE-1').later), /the rope is tested/);
});

test('a hold in the work list is named and leaves every start answer as it was; a config hold still blocks', async () => {
  const held = (await readingOf(changed((w) => { w.home['ops/queues/product-units.json'] = { units: { 'ROPE-1': { title: 'Rope', state: 'held' } } }; }))).doc;
  assert.deepEqual(entry('ROPE-1', held).holds.map((h) => h.from), ['queue']);
  const starts = (d) => Object.fromEntries(Object.entries(d.entries).map(([code, e]) => [code, [e.start.answer, ...e.start.reasons.map((r) => r.text)]]));
  assert.equal(entry('ROPE-1').start.answer, 'candidate');
  assert.deepEqual(starts(held), starts(doc));
  assert.deepEqual(held.together.sets, doc.together.sets);
  const stopped = (await readingOf(changed((w, cfg) => { (cfg.holds ??= []).push({ entry: 'ROPE-1', what: 'Region list', quote: 'wait', evidence: 'r.md:1' }); }))).doc;
  assert.deepEqual(entry('ROPE-1', stopped).holds.map((h) => h.from), ['config']);
  assert.equal(entry('ROPE-1', stopped).start.answer, 'blocked');
});

test('a blocker says when it bites: the start, the first step inside a slice, or a later slice only', async () => {
  const { doc: d } = await readingOf(changed((w, cfg) => {
    cfg.unrecorded_prerequisites = [
      { dependent: 'ROPE-1', what: 'the frame lands first', before: 'slice 1', inside_unit: true, evidence: 'r.md:1' },
      { dependent: 'ROPE-1', what: 'the nine tests are explained', before: 'slice 3', evidence: 'r.md:2' },
      { dependent: 'ROPE-1', what: 'the yarn is bought', before: 'slice 1', evidence: 'r.md:3' },
      { dependent: 'ROPE-1', what: 'the shed is open', evidence: 'r.md:4' },
    ];
  }));
  assert.deepEqual(d.blockers.filter((b) => b.dependent === 'ROPE-1').map((b) => [b.what, b.timing, b.slice, b.holdsStart]), [
    ['the frame lands first', 'first_step', 'slice 1', false],
    ['the nine tests are explained', 'later_slice', 'slice 3', false],
    ['the yarn is bought', 'start', 'slice 1', true],
    ['the shed is open', 'start', null, true],
  ]);
  assert.ok(validate(d), JSON.stringify(validate.errors));
});

test('two initiatives are compared by link identity, coverage and shared files, each on its own', async () => {
  const pair = (from, a, b) => from.across.find((x) => x.a === a && x.b === b);
  const linked = doc.across.find((x) => x.links.length);
  assert.deepEqual(linked.links[0], { from: 'DOCK-1', to: 'FERRY-1', origin: 'record alpha:docs/features/FERRY-1/feature.json depends_on' });
  assert.deepEqual([linked.known, linked.of], [9, 21]);
  const apart = doc.across.find((x) => !x.links.length && x.a === 'HARBOUR-1');
  assert.deepEqual([apart.links, apart.files], [[], []]);
  const before = apart.known;
  const { doc: shared } = await readingOf(changed((w, cfg) => {
    cfg.agreed_briefs['CRANE-1'] = { brief: 'x.md', files: ['forge/sack.js'] };
  }));
  const now = pair(shared, apart.a, apart.b);
  assert.deepEqual(now.files, [{ a: 'CRANE-1', b: 'SACK-1', path: 'forge/sack.js' }], 'a shared file is not a link');
  assert.deepEqual(now.links, []);
  assert.ok(now.known >= before);
});

// ---- 3. Starts: four separate answers -------------------------------------------------------------------------------
test('independence is transitive, and no recorded link is not the same as independent', async () => {
  const { doc: d } = await readingOf(changed((w, cfg) => { cfg.unrecorded_prerequisites = []; }));
  const verdict = (a, b) => d.pairs.find((p) => [p.a, p.b].sort().join() === [a, b].sort().join())?.verdict;
  assert.equal(verdict('CRANE-1', 'DOCK-1'), 'independent');
  assert.equal(verdict('DOCK-1', 'SACK-1'), 'no_recorded_link');
  const chain = entry('PORT-1', d);
  assert.deepEqual(chain.waits, ['FERRY-1'], 'the far prerequisite is reached through the near one');
  assert.ok(!d.pairs.some((p) => p.a === 'PORT-1' || p.b === 'PORT-1'), 'a waiting entry is never offered in a pair');
});

test('greedy sets keep the printed order and name the clash that kept an entry out', () => {
  assert.deepEqual(doc.together.sets[0], ['CRANE-1', 'DOCK-1', 'HELD-1', 'ROPE-1', 'WICK-1']);
  assert.deepEqual(doc.together.clashes, [{ a: 'DOCK-1', b: 'QUAY-1', path: 'compose/src/dock/' }]);
});

test('running work with an unknown scope means nothing is confirmed together', async () => {
  const { doc: d } = await readingOf(changed((w) => { delete w.home['ops/units/TIDE-1/brief.md']; }));
  assert.deepEqual(d.together.sets, []);
  assert.deepEqual(d.together.runningUnknown, ['TIDE-1']);
  assert.equal(entry('DOCK-1', d).start.answer, 'not_confirmed');
  assert.match(reasons('DOCK-1', d), /TIDE-1 is in progress and its file scope is unknown/);
});

test('an unknown or overlapping file scope, a hold and an open owner decision each block a start with their reason', () => {
  assert.match(reasons('PIER-1'), /no ## Files list/);
  assert.match(reasons('MOLE-1'), /1 of 2 listed paths not repo-qualified/);
  assert.match(reasons('SILT-1'), /Shares .* with TIDE-1, which is in progress/);
  assert.match(reasons('CRANE-1'), /build hold/);
  assert.match(reasons('WICK-1'), /owner decision needed/);
  for (const code of ['PIER-1', 'MOLE-1', 'SILT-1', 'CRANE-1', 'WICK-1']) assert.notEqual(entry(code).start.answer, 'candidate', code);
});

test('a reviewer, and an owner decision for a later slice or already resolved, do not block a start', async () => {
  assert.equal(entry('DOCK-1').start.answer, 'candidate');
  assert.equal(entry('DOCK-1').people[0].blocks, false);
  for (const extra of [{ before: 'slice 2' }, { resolved: true }, { blocks_start: false }]) {
    const { doc: d } = await readingOf(changed((w, cfg) => { Object.assign(cfg.people[2], extra); }));
    assert.equal(entry('WICK-1', d).start.answer, 'candidate', JSON.stringify(extra));
  }
});

// ---- 4. Chains ---------------------------------------------------------------------------------------------------------
test('every tied longest chain is kept, with its shape and the step they all pass', () => {
  const t = target('HARBOUR-1', 'CUSTOMS-1');
  assert.equal(t.steps, 4);
  assert.deepEqual(t.chains.map((c) => c[0]), ['CRANE-1', 'DOCK-1']);
  assert.deepEqual(t.shape, [['CRANE-1', 'DOCK-1'], ['FERRY-1'], ['PORT-1'], ['CUSTOMS-1']]);
  assert.deepEqual(t.common, ['FERRY-1', 'PORT-1'], 'on every chain, the end itself not counted');
});

test('a step on every chain is a different question from the step with the most behind it', () => {
  const t = target('HARBOUR-1', 'CUSTOMS-1');
  assert.deepEqual(t.blocksMost.map((b) => [b.step, b.count]), [['CRANE-1', 3], ['DOCK-1', 3]]);
  assert.ok(t.blocksMost.every((b) => !t.common.includes(b.step) && b.why.length));
});

test('ties that are not every combination get no shape, and a single path has no common-step answer: there is nothing to compare', () => {
  const tied = [['A', 'C', 'E'], ['B', 'D', 'E']];
  assert.equal(shapeOf(tied), null);
  assert.deepEqual(commonSteps(tied, 'E'), []);
  assert.deepEqual(commonSteps([['A', 'B', 'E']], 'E'), []);
});

test('each target of one initiative has its own chain', () => {
  assert.equal(target('HARBOUR-1', 'PORT-1').steps, 3);
  assert.deepEqual(target('HARBOUR-1', 'PORT-1').common, ['FERRY-1']);
  assert.equal(tree('HARBOUR-1').defaultTarget, 'PORT-1');
});

test('a cycle is reported once and its repeated link is never counted', () => {
  const t = target('loops', 'LOOP-ROOT-1');
  assert.equal(t.state, 'cycle');
  assert.deepEqual(t.cycles, ['LOOP-A-1 waits on LOOP-B-1 waits on LOOP-A-1']);
  assert.deepEqual(t.chains, [['DOCK-1', 'LOOP-B-1', 'LOOP-A-1', 'LOOP-ROOT-1']]);
  assert.equal(typeof longestPaths, 'function');
});

test('a completed target and a missing target say so, and the target beside them is unaffected', () => {
  assert.equal(target('loops', 'DONE-1').state, 'complete');
  assert.equal(target('loops', 'NOWHERE-1').state, 'missing');
  assert.equal(target('MILL-1', 'MILL-1').state, 'open');
  assert.equal(target('MILL-1', 'MILL-1').steps, 3);
});

test('a prerequisite with no record is named on its dependent and flagged', () => {
  assert.match(reasons('CUSTOMS-1'), /GONE-1 \(no record\)/);
  assert.match(doc.problems.join(), /GONE-1: named as a prerequisite but has no feature\.json record/);
});

test('a missing record on a chain is flagged on that chain', async () => {
  const { doc: d } = await readingOf(changed((w) => { w.repos['work/alpha'].main['docs/features/CUSTOMS-1/feature.json'].depends_on = ['GONE-1']; }));
  assert.deepEqual(target('HARBOUR-1', 'CUSTOMS-1', d).noRecord, ['GONE-1']);
});

test('only steps with at least two steps behind them are listed as blocking the most', () => {
  for (const t of doc.trees) for (const x of t.targets) assert.ok(x.blocksMost.every((b) => b.count >= 2), t.key + ' ' + x.key);
  assert.ok(!target('HARBOUR-1', 'PORT-1').blocksMost.some((b) => b.step === 'FERRY-1'), 'FERRY-1 has one step behind it');
});

// ---- 5. Nothing lost in silence -------------------------------------------------------------------------------------
test('an unreadable ref and job record are named, logged as WARNING, and the reading is not complete', async () => {
  const { doc: d, said } = await readingOf(incompleteWorld());
  assert.equal(d.complete, false);
  assert.match(d.warnings.map((w) => w.what).join(), /origin\/never-pushed unreadable.*job record for SAIL-1 unreadable/);
  assert.ok(said.length >= 2 && said.every((l) => l.includes('WARNING')), said.join('\n'));
  assert.notEqual(entry('SAIL-1', d).start.answer, 'candidate', 'lost evidence never reads as free to start');
});

test('an unreadable feature.json is named and the other entries stay', async () => {
  const { doc: d } = await readingOf(changed((w) => { w.repos['work/alpha'].main['docs/features/BUOY-1/feature.json'] = '{broken'; }));
  assert.match(d.warnings.map((w) => w.what).join(), /unreadable feature\.json for BUOY-1/);
  assert.equal(d.complete, false);
  assert.ok(entry('DOCK-1', d));
});

test('an unreadable wave run is named, not read as "nothing running"', async () => {
  const { doc: d } = await readingOf(changed((w) => { w.home['.stratum/ts/flows/mill-run-0001.json'] = '{broken'; }));
  assert.equal(d.complete, false);
  assert.match(JSON.stringify(d.warnings), /mill-run|MILL-WAVE-1/);
});

test('a step is named by its title, else by the first sentence of its description, else not at all', () => {
  assert.equal(titleOf({ title: 'Open the port', description: 'Other.' }), 'Open the port');
  assert.equal(titleOf({ description: 'Open the port. Then more, e.g. the crane.\nSecond line' }), 'Open the port');
  const long = titleOf({ description: 'word '.repeat(60) });
  assert.ok(long.length <= 91 && long.endsWith('word…'), long);
  assert.equal(titleOf({ description: '' }), null);
  assert.equal(titleOf(undefined), null);
  assert.equal(titleOf({ description: 'depends on it all' }, 'Pier open'), 'Pier open', 'a configured target name beats a description');
  assert.equal(titleOf({ title: 'Open the port' }, 'Pier open'), 'Open the port');
});

test('a second reading with the same cache sees a change on disk', async () => {
  const { createInitiativeCache } = await import('../lib/initiative-paths-sources.js');
  const home = newHome(); const { env, paths } = buildWorld(home);
  const cache = createInitiativeCache(); const read = () => loadInitiativePaths({ paths: paths(), env, cache, log: () => {} });
  assert.equal((await read()).entries['PIER-1'].scope.files, null);
  put(home, { 'ops/units/PIER-1/brief.md': '# Pier\n\n## Files\n- `compose/src/pier-two.js`\n' });
  assert.deepEqual((await read()).entries['PIER-1'].scope.files, ['compose/src/pier-two.js']);
});

test('configured targets outside the root retain their blockers and prerequisites without expanding start authority', async () => {
  const { doc: answer } = await readingOf(changed((world, cfg) => {
    const files = world.repos['work/alpha'].main;
    for (const [code, depends_on] of [['EXIT-1', ['OUTSIDE-1']], ['OUTSIDE-1', []], ['END-1', []]]) {
      files['docs/features/' + code + '/feature.json'] = { code, status: 'PLANNED', depends_on };
    }
    cfg.trees[0].targets.push({ name: 'Other target', end: 'EXIT-1' });
    cfg.trees[0].initiative_end = 'END-1';
    cfg.unrecorded_prerequisites.push({ dependent: 'EXIT-1', what: 'External confirmation', evidence: 'plan.md' });
  }));
  assert.ok(validate(answer), JSON.stringify(validate.errors));
  const shown = tree('HARBOUR-1', answer);
  assert.ok(shown.members.includes('EXIT-1'));
  assert.ok(shown.members.includes('END-1'));
  assert.ok(shown.edges.some(e => e.from === 'OUTSIDE-1' && e.to === 'EXIT-1'));
  assert.ok(answer.blockers.some(b => b.dependent === 'EXIT-1' && b.what === 'External confirmation'));
  const x = target('HARBOUR-1', 'EXIT-1', answer);
  assert.equal(x.chains.length, 2);
  assert.equal(entry('EXIT-1', answer).start.answer, 'waiting');
  assert.match(reasons('OUTSIDE-1', answer), /outside the initiative roots/);
  assert.ok(!answer.together.candidates.includes('OUTSIDE-1'));
});
