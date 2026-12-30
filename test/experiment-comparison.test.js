// tree-wide: copies docs/features/COMP-MODEL-AB-DECISION
/**
 * COMP-ROOM-LEARNING, LEARNING-21: finished model comparisons from the stored runs, with sample size and missing values.
 * Disposable projects on disk, the real route over them, and the runs kept in this repository.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import express from 'express';
import { readComparisons } from '../lib/experiment-comparison.js';
import { attachModelComparisons } from '../server/model-comparisons.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const run = (configLabel, { cost = {}, accuracy = 1, version = '2', day = 1, model = `model-of-${configLabel}`, ...rest } = {}) => ({
  configLabel, archetype: { id: 'debug', version },
  candidateResolved: model && { modelID: model, effort: 'high' },
  manifest: { fixtureGoal: 'Find the seeded fault', startedAt: `2026-12-0${day}T10:00:00.000Z`, artifact: '/private/place' },
  metrics: {
    cost: { usd: 0.2, usdIsLowerBound: false, tokensIn: 900, tokensOut: 90, calls: 1, wallMs: 60000, ...cost },
    outcome: { completed: true, testsPass: null },
    stage: { accuracy, oracleError: null, canaryOk: true, mechanismEngaged: true },
  }, judge: null, budget: { stoppedBy: null }, ...rest,
});
const times = (n, make) => Array.from({ length: n }, (_, i) => make(i));

function project() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_model_comparisons_')));
  made.push(root);
  return root;
}
function store(root, runs, { name = 'one', under = 'docs/features/FX-1/experiments', results } = {}) {
  const dir = join(root, under, `${name}-exp`);
  mkdirSync(dir, { recursive: true });
  runs.forEach((r, i) => {
    const id = `secret-run-${i}`;
    mkdirSync(join(dir, 'runs', id), { recursive: true });
    if (r !== null) writeFileSync(join(dir, 'runs', id, `${id}.json`), typeof r === 'string' ? r : JSON.stringify(r));
  });
  if (results) writeFileSync(join(dir, 'results.json'), typeof results === 'string' ? results : JSON.stringify(results));
  return dir;
}
const read = (root) => readComparisons(root, join(root, 'docs/features'));
const reading = (c, id) => c.readings.find((r) => r.id === id);
const side = (c, label) => c.sides.find((s) => s.label === label);

test('five finished runs a side: typical value, range, sample and the side that stands out', () => {
  const root = project();
  store(root, [
    ...times(5, (i) => run('a', { day: 1 + i, cost: { usd: 0.4 + i / 100 } })),
    ...times(5, (i) => run('b', { day: 1 + i, cost: { usd: 0.1 + i / 100 } })),
  ]);
  const { comparisons: [c], minKnown } = read(root);
  assert.equal(minKnown, 5);
  assert.deepEqual(c.problem, { kind: 'debug', goal: 'Find the seeded fault', version: '2' });
  assert.deepEqual([c.from, c.through], ['2026-12-01T10:00:00.000Z', '2026-12-05T10:00:00.000Z']);
  assert.deepEqual(side(c, 'a').models, [{ model: 'model-of-a', effort: 'high', runs: 5 }]);
  const cost = side(c, 'b').measures.cost;
  assert.deepEqual([cost.known, cost.none, cost.unreadable, Number(cost.typical.toFixed(6)), cost.least, cost.most], [5, 0, 0, 0.12, 0.1, 0.14]);
  assert.deepEqual(reading(c, 'cost'), { id: 'cost', first: 'b', none: null, overlap: false });
  assert.match(reading(c, 'accuracy').none, /tie/);
  for (const id of ['tokensIn', 'tokensOut']) assert.match(reading(c, id).none, /do not count tokens the same way/);
  assert.equal(reading(c, 'testsPass'), undefined, 'a measure nobody recorded is not listed');
});

test('ranges that reach into each other are said to overlap', () => {
  const root = project();
  store(root, [...times(5, (i) => run('a', { cost: { usd: 0.3 + i / 10 } })), ...times(5, (i) => run('b', { cost: { usd: 0.1 + i / 10 } }))]);
  const { first, overlap } = reading(read(root).comparisons[0], 'cost');
  assert.deepEqual([first, overlap], ['b', true]);
});

test('four runs give a range, no typical value and no side', () => {
  const root = project();
  store(root, [...times(5, () => run('a')), ...times(4, () => run('b', { cost: { usd: 0.01 } }))]);
  const [c] = read(root).comparisons;
  assert.equal(side(c, 'b').measures.cost.typical, null);
  assert.equal(side(c, 'b').measures.cost.least, 0.01);
  assert.equal(reading(c, 'cost').first, null);
  assert.match(reading(c, 'cost').none, /too few runs of b, 5 needed/);
});

test('an unknown cost, time or token count is unknown, never 0, and wins nothing', () => {
  const root = project();
  store(root, [...times(5, () => run('a')),
    run('b', { cost: { usd: null } }), run('b', { cost: { usd: 0.01, usdIsLowerBound: true } }),
    ...times(3, () => run('b', { cost: { usd: null, tokensIn: 0, tokensOut: 0, wallMs: 0 } }))]);
  const [c] = read(root).comparisons;
  const { cost, time, tokensIn } = side(c, 'b').measures;
  assert.deepEqual([cost.known, cost.none, cost.least], [0, 5, null]);
  assert.deepEqual([time.known, time.none, time.least], [2, 3, 60000]);
  assert.deepEqual([tokensIn.known, tokensIn.none], [2, 3]);
  assert.match(reading(c, 'cost').none, /unknown for b/);
  for (const id of ['cost', 'time', 'tokensIn']) assert.equal(reading(c, id).first, null, id);
});

test('runs that failed, were not started or ran out of time are counted and leave no side named', () => {
  const root = project();
  const failed = { metrics: { cost: { tokensIn: 0, wallMs: 0 }, outcome: { completed: false } }, _error: 'boom at /private/place' };
  store(root, [...times(5, () => run('a')), ...times(5, () => run('b', { cost: { usd: 0.01 } })),
    run('b', failed), run('b', { ...failed, _error: undefined, skipped: 'budget' }), run('b', { ...failed, budget: { stoppedBy: 'timeout' } }), null]);
  const [c] = read(root).comparisons;
  assert.deepEqual(side(c, 'b').runs, { total: 8, finished: 5, notStarted: 1, timedOut: 1 });
  assert.equal(side(c, 'b').measures.cost.none, 3);
  assert.match(reading(c, 'cost').none, /b finished 5 of 8 runs/);
  assert.equal(c.lost, 1);
});

test('an answer whose own checks did not hold is not usable as quality', () => {
  const root = project();
  const broken = run('b');
  broken.metrics.stage.canaryOk = false;
  store(root, [...times(5, () => run('a', { accuracy: 0.5 })), ...times(4, () => run('b')), broken]);
  const [c] = read(root).comparisons;
  const { known, unreadable } = side(c, 'b').measures.accuracy;
  assert.deepEqual([known, unreadable], [4, 1]);
  assert.equal(reading(c, 'accuracy').first, null);
});

test('two versions of the problem are two comparisons, and a model nobody recorded is missing', () => {
  const root = project();
  store(root, [...times(5, () => run('a', { version: '1' })), ...times(5, () => run('b', { version: '2', day: 2, model: null }))]);
  const { comparisons } = read(root);
  assert.deepEqual(comparisons.map((c) => c.problem.version), ['2', '1']);
  assert.equal(new Set(comparisons.map((c) => c.key)).size, 2);
  assert.deepEqual([comparisons[0].sides[0].models, comparisons[0].sides[0].modelMissing], [[], 5]);
  for (const c of comparisons) assert.match(reading(c, 'cost').none, /nothing to compare with/);
});

test('an old summary without its runs: a value counts only with its number of runs', () => {
  const root = project();
  const config = (label, usd) => ({ label, nCompleted: 5, nTotal: 5, metrics: {
    'cost.usd': { median: usd, min: usd, max: usd }, 'cost.wallMs': { median: usd * 1000, min: 1, max: 900, n: 5 } } });
  store(root, [], { results: { generatedAt: '2026-12-03T00:00:00.000Z', configs: [config('a', 0.4), config('b', 0.1)] } });
  const [c] = read(root).comparisons;
  assert.equal(c.summaryOnly, true);
  assert.deepEqual([side(c, 'b').measures.cost.known, side(c, 'b').measures.cost.unreadable], [0, 5]);
  assert.equal(reading(c, 'cost').first, null);
  assert.equal(reading(c, 'time').first, 'b');
  assert.equal(c.problem.version, null);
});

test('damaged files are counted, links are not followed, and the same name in two places stays two', () => {
  const root = project();
  store(root, ['{ not json'], { name: 'damaged' });
  store(root, [], { name: 'broken-summary', results: 'nonsense' });
  store(root, [], { name: 'empty' });
  store(root, [run('a')], { name: 'same' });
  store(root, [run('a')], { name: 'same', under: 'docs/features/FX-1' });
  store(root, [run('a')], { name: 'same', under: 'experiments' });
  const outside = project();
  symlinkSync(store(outside, [run('outside')]), join(root, 'experiments', 'linked-exp'));
  const found = read(root);
  assert.equal(found.unreadable, 2);
  assert.equal(found.comparisons.length, 3);
  assert.equal(new Set(found.comparisons.map((c) => c.key)).size, 3);
  assert.ok(found.comparisons.every((c) => c.name === 'same'));
  assert.deepEqual(read(project()), { minKnown: 5, comparisons: [], unreadable: 0, notRead: 0 });
});

/** Every file of a folder with its content, to show that reading left all of it alone. */
function print(dir) {
  const hash = createHash('sha256');
  for (const name of readdirSync(dir, { recursive: true }).sort()) {
    hash.update(name);
    try { hash.update(readFileSync(join(dir, name))); } catch { /* a folder */ }
  }
  return hash.digest('hex');
}

test('the comparisons kept in this repository, whose single runs are not published, read, name no side, and nothing is written', () => {
  const root = project();
  const kept = 'docs/features/COMP-MODEL-AB-DECISION';
  cpSync(join(REPO, kept), join(root, kept), { recursive: true });
  const before = print(root);
  const { comparisons, unreadable } = read(root);
  assert.equal(unreadable, 0);
  const c = comparisons.find((x) => x.name === 'discriminate-debug');
  assert.deepEqual(c.sides.map((s) => [s.label, s.runs.total, s.measures.accuracy.known]).sort(),
    [['codex-standard', 5, 0]]);
  assert.ok(c.readings.every((r) => r.first === null));
  const small = comparisons.find((x) => x.name === 'skeleton-debug');
  assert.ok(small.readings.every((r) => r.first === null));
  assert.equal(print(root), before);
});

test('the route: this workspace only, no parameters, no ids, paths or error text, and a failure is a failure', async () => {
  const root = project();
  store(root, [run('a'), run('b', { _error: 'boom at /private/place' }), null]);
  let workspace = { root, id: 'shop' };
  const app = express();
  app.use((req, res, next) => { req.workspace = workspace; next(); });
  attachModelComparisons(app);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const get = (query = '', id = 'shop') => fetch(`http://127.0.0.1:${server.address().port}/api/process/comparisons${query}`,
    { headers: id ? { 'X-Compose-Workspace-Id': id } : {} });
  try {
    const ok = await get();
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('cache-control'), /no-store/);
    const body = await ok.text();
    assert.equal(JSON.parse(body).workspaceId, 'shop');
    assert.equal(JSON.parse(body).comparisons.length, 1);
    const contract = JSON.parse(readFileSync(join(REPO, 'docs/features/COMP-ROOM-LEARNING/model-comparison-contract.json'), 'utf8'));
    const ajv = new Ajv({ strict: false, formats: { 'date-time': true } });
    assert.ok(ajv.validate(contract, JSON.parse(body)), ajv.errorsText());
    assert.doesNotMatch(body, /secret-run|private|boom/);
    assert.ok(!body.includes(root));
    assert.equal((await get('?path=/etc')).status, 400);
    assert.equal((await get('', 'other')).status, 409);
    assert.equal((await get('', null)).status, 409);
    // A place that cannot be listed is not "none".
    workspace = { root: join(root, 'x'.repeat(300)), id: 'shop' };
    assert.equal((await get()).status, 503);
  } finally { server.closeAllConnections(); server.close(); }
});
