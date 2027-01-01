// Ordinary histories made by the real Stratum engine must stay selectable as baselines.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { resolveStratumBin } from '../lib/stratum-engine.js';
import { serve } from './helpers/lesson-server.js';

const dist = dirname(dirname(realpathSync(resolveStratumBin('cli'))));
const load = file => import(join(dist, file));
const tick = () => new Promise(done => setTimeout(done, 5));
// Stratum keeps the first guard folder it resolves in a process, so every project here shares one.
const guards = realpathSync(mkdtempSync(join(tmpdir(), 'test_lesson_guards_')));
after(() => rmSync(guards, { recursive:true, force:true }));

// A disposable project with a plan and a build step, driven through Stratum's own functions.
async function project(t, { attempts = 1 } = {}) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'test_lesson_history_')));
  t.after(() => rmSync(parent, { recursive:true, force:true }));
  const root = join(parent, 'test-history');
  const store = join(parent, 'flows');
  mkdirSync(join(root, '.compose'), { recursive:true });
  mkdirSync(store);
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ workspaceId:'test-history',
    project:{ name:'test-history', modules:[], lanes:[] }, capabilities:{ phaseScopedTools:true } }));
  const env = { HOME:parent, STRATUM_STATE_ROOT:store, STRATUM_GUARDS_DIR:guards,
    STRATUM_CONFIG_FILE:join(parent, 'no-config.toml'), STRATUM_LEARN_DELIVER:'', STRATUM_LEARN_INLINE:'' };
  const before = { ...process.env };
  Object.assign(process.env, env);
  t.after(() => {
    for (const key of Object.keys(env)) {
      if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
    }
  });
  const { canonicalWorkspace } = await load('learn/workspace.js');
  assert.equal(await canonicalWorkspace(root), root, 'the disposable project is its own Stratum workspace');
  const { StratumEngine } = await load('engine/engine.js');
  const { createEvaluator } = await load('eval/expr.js');
  const engine = new StratumEngine({ stateRoot:store, evaluator:createEvaluator() });
  const step = (id, extra) => ({ id, do:'Write the ' + id, out:'Result', attempts, ...extra });
  const spec = { version:1, contracts:{ Result:{ outcome:'complete|failed' } },
    flows:{ entry:'main', main:{ input:{}, output:{ from:'${build.output}', contract:'Result' }, max_rounds:1,
      steps:[step('plan'), step('build', { after:['plan'] })] } } };

  async function start(offered) {
    process.env.STRATUM_LEARN_DELIVER = offered ? '1' : '';
    const plan = await engine.plan(spec, {}, { workspaceRoot:root });
    await tick();
    let token = plan.ready[0].dispatchToken;
    return { runId:plan.runId, async answer(stepId, outcome) {
      const next = await engine.stepDone(plan.runId, stepId, { output:{ outcome } }, token);
      token = next.ready?.[0]?.dispatchToken;
      await tick();
      return next;
    } };
  }
  async function author() {
    const { harvest } = await load('learn/harvest.js');
    const { classify } = await load('learn/classify.js');
    const { appendCandidates, authorCandidate } = await load('learn/candidate.js');
    const { records } = await harvest(store);
    const group = classify(records, { minRuns:1, minPairs:1 }).find(c =>
      c.applyEligible && c.groupingKey === 'step-agnostic' && c.contract.code === 'invalid_enum_value');
    const lesson = authorCandidate(group);
    await appendCandidates(root, [lesson]);
    return lesson;
  }
  const api = await serve(t, root, env);
  return { ...api, start, author, ...await load('learn/apply.js') };
}

const freeze = (sample, exclusions = []) => ({ action:'freeze', mark:randomUUID(), source:sample.source,
  revisionId:sample.revisionId, stepId:sample.stepId, exclusions });

test('a step with no run inside the text period leaves the other steps selectable', async t => {
  const p = await project(t);
  await (await p.start(false)).answer('plan', 'done');
  const lesson = await p.author();
  await p.applyCandidate(lesson, { enabled:true });
  const planned = await p.start(true);
  await planned.answer('plan', 'done'); // the run stops here, so no run without the text reaches build

  for (const action of ['withdraw', 'resume']) {
    const history = await p.read();
    const seen = history.lessons.find(l => l.clusterId === lesson.clusterId).version;
    const said = await p.post({ action, seen, clusterId:lesson.clusterId, reason:'Checking the cause.' });
    assert.equal(said.status, 200, JSON.stringify(said.body));
    await tick();
  }
  const later = await p.start(true);
  await later.answer('plan', 'complete'); // offers the text to build, after the period closed

  const history = await p.read();
  assert.deepEqual(history.issues, []);
  const [group] = history.groups;
  assert.deepEqual(group.steps, ['build', 'plan']);
  assert.ok(group.to, 'the withdrawal closed the period');
  assert.equal(history.learning.unavailable, undefined);
  assert.deepEqual(history.learning.available.map(s => s.stepId), ['plan']);
  const [sample] = history.learning.available;
  assert.deepEqual(sample.rows.map(r => [r.runId, r.offered, r.outcome]),
    [[planned.runId, true, 'not-holding']]);
  assert.equal((await p.post(freeze(sample))).status, 200);
  assert.equal((await p.read()).learning.saved[0].stepId, 'plan');
});
// One run: plan fails under the first text, the second text is applied, the retry answers under it.
async function retried(t, firstAnswer) {
  const p = await project(t, { attempts:2 });
  await (await p.start(false)).answer('plan', 'done');
  const first = await p.author();
  const { applyId } = await p.applyCandidate(first, { enabled:true });
  await (await p.start(false)).answer('plan', 'unrelated'); // new evidence for the next text
  const second = await p.author();
  assert.notEqual(second.revisionId, first.revisionId);
  const run = await p.start(true);
  await p.revertApply(applyId, second.scope.workspaceRoot, { enabled:true });
  await p.applyCandidate(second, { enabled:true });
  await run.answer('plan', firstAnswer); // attempt 1, which was offered the first text
  await run.answer('plan', 'complete');  // the retry, which was offered the second text
  await run.answer('build', 'complete');
  const history = await p.read();
  assert.deepEqual(history.offers.filter(o => o.runId === run.runId && o.stepId === 'plan').map(o => o.revisionId).sort(),
    [first.revisionId, second.revisionId].sort(), 'Stratum offered each text to the same run and step');
  return { p, run, history, first, second };
}

// firstAnswer 'done' fails on the lesson's own fault. The number 7 fails on another fault, so Stratum judges the
// first text by what the retry did.
for (const [name, firstAnswer, firstOutcome] of [
  ['a failure recorded before the newer text keeps its result', 'done', 'not-holding'],
  ['a result recorded after the newer text is unknown for the older one', 7, 'unknown'],
]) {
  test('a retried step stands once in each text: ' + name, async t => {
    const { p, run, history, first, second } = await retried(t, firstAnswer);
    assert.deepEqual(history.issues, []);
    assert.equal(history.learning.unavailable, undefined);
    const plan = id => history.learning.available.find(s => s.revisionId === id && s.stepId === 'plan');
    const rows = id => plan(id).rows.filter(r => r.runId === run.runId).map(r => r.outcome);
    assert.deepEqual(rows(first.revisionId), [firstOutcome]);
    assert.deepEqual(rows(second.revisionId), ['held']);
    for (const revision of [first, second]) {
      assert.equal((await p.post(freeze(plan(revision.revisionId)))).status, 200);
    }
    assert.equal((await p.read()).learning.saved.length, 2);
  });
}
test('only a retry may repeat a run and step in a second text', async () => {
  const { learningSamples } = await import('../lib/learning-samples.js');
  const [older, newer, cluster] = ['1', '2', '3'].map(c => c.repeat(64));
  const [first, second] = ['2026-12-20T12:00:00Z', '2026-12-21T12:00:00Z'];
  const offer = (revisionId, runId, at) =>
    ({ revisionId, clusterId:cluster, runId, stepId:'plan', outcome:'unknown', at, offeredAt:at });
  const tally = n => ({ runs:n, held:0, cameBack:0, unknown:n });
  const group = (revisionId, from, to, others = []) => ({ revisionId, clusterId:cluster, flow:'main', steps:['plan'],
    from, to, minKnown:5, offered:tally(1), without:tally(others.length),
    others:others.map(runId => ({ runId, stepId:'plan', outcome:'unknown', at:from })) });
  const history = groups => ({ groups, revisions:[older, newer].map(revisionId => ({ revisionId, clusterId:cluster, flow:'main' })),
    offers:[offer(older, 'one', first), offer(newer, 'two', second)] });
  const clean = history([group(older, first, second), group(newer, second, null, ['three'])]);
  assert.equal(learningSamples(clean, 'project').length, 2);
  // Offered under one text and listed as not offered under the other, then not offered under both.
  for (const groups of [
    [group(older, first, second), group(newer, second, null, ['one'])],
    [group(older, first, second, ['three']), group(newer, second, null, ['three'])],
  ]) assert.throws(() => learningSamples(history(groups), 'project'), /Unverifiable/);
});
