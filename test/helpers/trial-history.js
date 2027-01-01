// A disposable project for correction trials. Runs, texts and offers come from Stratum's own engine, build records from
// Compose's own writer and every save from the real desktop route. Simulated: the agent's answers, the cost of a build and
// the wording of a second text, because Stratum only writes texts from a template.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { after } from 'node:test';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { appendBuildHistory } from '../../lib/build-history.js';
import { resolveStratumBin } from '../../lib/stratum-engine.js';
import { serve } from './lesson-server.js';

const dist = dirname(dirname(realpathSync(resolveStratumBin('cli'))));
const load = file => import(join(dist, file));
const tick = () => new Promise(done => setTimeout(done, 5));
const DAY = 86_400_000;
let guards; // Stratum keeps the first guard folder it resolves in a process
after(() => guards && rmSync(guards, { recursive:true, force:true }));

const step = (id, extra) => ({ id, do:'Write the ' + id, out:'Result', attempts:4, ...extra });
const spec = { version:1, contracts:{ Result:{ outcome:'complete|failed', note:'string' } },
  flows:{ entry:'main', main:{ input:{ featureCode:'string' }, output:{ from:'${plan.output}', contract:'Result' }, max_rounds:1,
    steps:[step('plan')] } } };

export const settings = (extra = {}) => ({ reason:'A repeat failure', correction:'Name the allowed outcomes.', reviewer:'Ruze',
  verifier:'Build lead', sampleSize:1, maxRecurrence:50, maxCostUsd:100,
  reviewOn:new Date(Date.now() + 8 * DAY).toISOString().slice(0, 10), stopWhen:'Stop at the first missing report.', ...extra });

export async function trialProject(t) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'test_trial_')));
  guards ??= realpathSync(mkdtempSync(join(tmpdir(), 'test_trial_guards_')));
  t.after(() => rmSync(parent, { recursive:true, force:true }));
  const root = join(parent, 'test-history'), store = join(parent, 'flows'), dataDir = join(root, '.compose/data');
  mkdirSync(dataDir, { recursive:true });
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
  const { applyCandidate, revertApply } = await load('learn/apply.js');
  const candidates = await load('learn/candidate.js');
  const engine = new StratumEngine({ stateRoot:store, evaluator:createEvaluator() });
  const api = await serve(t, root, env);

  /** One build of a feature. `answers` in order, each 'complete' or a refused word. `during[i]` runs while answer i is
   *  awaited: Stratum picks the text of a retry at the moment the answer before it fails. */
  async function build(featureCode, answers = ['complete'], { offered = true, uses = null, cost = 2, during = [], retryOf } = {}) {
    process.env.STRATUM_LEARN_DELIVER = offered ? '1' : '';
    const startedAt = new Date().toISOString();
    await tick();
    const plan = await engine.plan(spec, { featureCode }, { workspaceRoot:root });
    let token = plan.ready[0].dispatchToken;
    for (const [i, outcome] of answers.entries()) {
      await tick();
      await during[i]?.();
      const note = uses ? `Done. [followed lesson ${uses.slice(0, 12)}]` : 'Done.';
      const next = await engine.stepDone(plan.runId, 'plan', { output:{ outcome, note } }, token);
      token = next.ready?.[0]?.dispatchToken;
    }
    await tick();
    appendBuildHistory(dataDir, { featureCode, flowId:plan.runId, mode:'build', workflow:'build', status:'complete', startedAt,
      completedAt:new Date().toISOString(), cost_usd:cost, usd_source:'reported', usd_unknown_count:0, retryOf,
      stepCount:1, steps:[{ id:'plan', status:'complete', retries:answers.length - 1 }] });
    await tick();
    return plan.runId;
  }

  /** The text Stratum writes from a refused answer, and a second wording of the same lesson. */
  async function texts() {
    const { harvest } = await load('learn/harvest.js');
    const { classify } = await load('learn/classify.js');
    const { records } = await harvest(store);
    const first = candidates.authorCandidate(classify(records, { minRuns:1, minPairs:1 }).find(c =>
      c.applyEligible && c.groupingKey === 'step-agnostic' && c.contract.code === 'invalid_enum_value'));
    const guidance = 'Answer with one of the two allowed words, never with a word of your own.';
    const reworded = { ...first, rendered:{ ...first.rendered, guidance,
      content:first.rendered.content.replace(first.rendered.guidance, guidance) } };
    const second = { ...reworded, revisionId:candidates.computeRevisionId(reworded) };
    await candidates.appendCandidates(root, [first, second]);
    return { first, second };
  }

  let active;
  /** Put this text in the guidance, and take out the one that was there. */
  async function use(text) {
    if (active) await revertApply(active, root, { enabled:true });
    active = (await applyCandidate(text, { enabled:true })).applyId;
    await tick();
  }

  const send = async body => {
    const answer = await api.post(body);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    await tick();
    return body.mark;
  };
  const history = api.read;
  const sample = async revisionId => (await history()).learning.available.find(s => s.revisionId === revisionId);
  const saved = async () => (await history()).learning.saved[0];
  async function freeze(text) {
    const { source, revisionId, stepId } = await sample(text.revisionId);
    return send({ action:'freeze', mark:randomUUID(), source, revisionId, stepId, exclusions:[] });
  }
  async function propose(text, extra) {
    const base = await saved();
    const [last] = base.trials;
    return send({ action:'propose-trial', mark:randomUUID(), baseline:base.mark, seen:last?.digest ?? base.digest,
      previous:last?.mark ?? null, revisionId:text?.revisionId ?? null, settings:settings(extra) });
  }
  async function decide(decision) {
    const [trial] = (await saved()).trials;
    return send({ action:'review-trial', mark:randomUUID(), trial:trial.mark, seen:trial.digest, decision, reason:'Checked.' });
  }

  /** A baseline of two features under the first text, and the second wording in use. */
  async function ready() {
    await build('F0', ['done'], { offered:false });
    const both = await texts();
    await use(both.first);
    await build('F1');
    await build('F2', ['done', 'complete']);
    await freeze(both.first);
    await use(both.second);
    return both;
  }
  async function withdraw() {
    const { version } = (await history()).lessons[0];
    await send({ action:'withdraw', seen:version, clusterId:(await history()).revisions[0].clusterId, reason:'Checking the cause.' });
  }
  return { ...api, withdraw, root, store, dataDir, build, texts, use, sample, saved, freeze, propose, decide, ready };
}
