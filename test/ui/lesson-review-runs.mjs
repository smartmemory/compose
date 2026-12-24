// One lesson with a whole life, in a disposable store: two texts, a proposal whose review is overdue, runs that were offered
// each text, runs that were not, one that reported use. Everything goes through Stratum's own functions; only the clock of
// this child is set back, so that a review date can lie in the past. Needs a Stratum that records proposals.
import { basename, dirname, join } from 'node:path';
import { mkdirSync, realpathSync } from 'node:fs';
import { resolveStratumBin } from '../../lib/stratum-engine.js';

const DAY = 86_400_000;
const RealDate = Date;
let back = 0;
globalThis.Date = class extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(RealDate.now() - back); }
  static now() { return RealDate.now() - back; }
};

const root = realpathSync(process.argv[2]);
if (!basename(root).startsWith('test_lesson_ui_')) throw Error('Expected an isolated lesson history test directory');
const ws = join(root, 'test-history');
const store = join(root, 'flows');
mkdirSync(ws, { recursive: true });
mkdirSync(store, { recursive: true });
Object.assign(process.env, { HOME: root, STRATUM_GUARDS_DIR: join(root, 'guards'),
  STRATUM_CONFIG_FILE: join(root, 'no-config.toml'), STRATUM_LEARN_DELIVER: '', STRATUM_LEARN_INLINE: '' });
const dist = dirname(dirname(realpathSync(resolveStratumBin('cli'))));
const load = (file) => import(join(dist, file));
const { StratumEngine } = await load('engine/engine.js');
const { createEvaluator } = await load('eval/expr.js');
const { applyCandidate, revertApply } = await load('learn/apply.js');
const { appendCandidates, authorCandidate } = await load('learn/candidate.js');
const { harvest } = await load('learn/harvest.js');
const { classify } = await load('learn/classify.js');
const { decideProposal, localDay, proposeLesson } = await load('learn/lifecycle.js');

const { canonicalWorkspace } = await load('learn/workspace.js');
// Stratum writes to the main checkout of the folder it is given: inside any other project that would be the real record.
if (await canonicalWorkspace(ws) !== ws) throw Error('The test directory lies inside another project');

const engine = new StratumEngine({ stateRoot: store, evaluator: createEvaluator() });
const tick = () => new Promise((resolve) => setTimeout(resolve, 4));
async function run(outcome, { summary = 'All parts are planned.', offered = false } = {}) {
  process.env.STRATUM_LEARN_DELIVER = offered ? '1' : '';
  const spec = { version: 1, contracts: { Result: { outcome: 'complete|failed', summary: 'string' } },
    flows: { entry: 'plan_work', plan_work: { input: {}, output: { from: '${plan.output}', contract: 'Result' }, max_rounds: 1,
      steps: [{ id: 'plan', do: 'Write a plan', out: 'Result', attempts: 1 }] } } };
  const plan = await engine.plan(spec, {}, { workspaceRoot: ws });
  await tick();
  if (outcome) await engine.stepDone(plan.runId, 'plan', { output: { outcome, summary } }, plan.ready[0].dispatchToken);
  await tick();
  back -= 3_600_000; // the next run is an hour later
  return plan.runId;
}
async function author() {
  const { records } = await harvest(store);
  const lesson = authorCandidate(classify(records, { minRuns: 1, minPairs: 1 }).find((c) => c.applyEligible && c.contract.code === 'invalid_enum_value'));
  await appendCandidates(ws, [lesson]);
  return lesson;
}

back = 10 * DAY;
const source = await run('done');
const first = await author();
const { proposalId } = await proposeLesson(ws, { revisionId: first.revisionId, by: 'human',
  reason: 'The plan step answered with a word the check does not know.', measure: 'The plan step passes on its first try.',
  reviewOn: localDay(new Date(Date.now() + 7 * DAY)) });
await decideProposal(ws, { proposalId, decision: 'approved', reason: 'Clear and small.', by: 'human' });
const { applyId } = await applyCandidate(first, { enabled: true });
const used = await run('complete', { offered: true, summary: `Planned. [followed lesson ${first.revisionId.slice(0, 12)}]` });
const silent = await run('complete', { offered: true });
const failed = await run('done', { offered: true });
const without = [await run('complete'), await run('finished')];
const second = await author();
await revertApply(applyId, ws, { enabled: true });
await applyCandidate(second, { enabled: true });
const late = await run('complete', { offered: true });
console.log(JSON.stringify({ source, used, silent, failed, without, late, clusterId: first.clusterId, first: first.revisionId, second: second.revisionId }));
