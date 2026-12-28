// Run only in a child with a disposable flow store, guards and workspace.
import { basename, dirname, join } from 'node:path';
import { realpathSync, mkdirSync } from 'node:fs';
import { resolveStratumBin } from '../../lib/stratum-engine.js';

const root = realpathSync(process.argv[2]);
if (!basename(root).startsWith('test_lesson_ui_')) throw Error('Expected an isolated lesson history test directory');
const ws = join(root,'test-history');
const store = join(root,'flows');
mkdirSync(ws);
mkdirSync(store);
Object.assign(process.env, { HOME:root, STRATUM_GUARDS_DIR:join(root,'guards'),
  STRATUM_CONFIG_FILE:join(root,'no-config.toml'), STRATUM_LEARN_DELIVER:'', STRATUM_LEARN_INLINE:'' });
const dist = dirname(dirname(realpathSync(resolveStratumBin('cli'))));
const { StratumEngine } = await import(join(dist,'engine/engine.js'));
const { createEvaluator } = await import(join(dist,'eval/expr.js'));
const { applyCandidate } = await import(join(dist,'learn/apply.js'));
const { appendCandidates, authorCandidate } = await import(join(dist,'learn/candidate.js'));
const { harvest } = await import(join(dist,'learn/harvest.js'));
const { classify } = await import(join(dist,'learn/classify.js'));
const engine = new StratumEngine({ stateRoot:store, evaluator:createEvaluator() });
async function execute(outcome) {
  const spec = { version:1, contracts:{ Result:{ outcome:'complete|failed' } },
    flows:{ entry:'main', main:{ input:{}, output:{ from:'${plan.output}',contract:'Result' }, max_rounds:1,
      steps:[{ id:'plan', do:'Write a plan', out:'Result', attempts:1 }] } } };
  const plan = await engine.plan(spec, {}, { workspaceRoot:ws });
  if (outcome) await engine.stepDone(plan.runId, 'plan', { output:{outcome} }, plan.ready[0].dispatchToken);
  return plan.runId;
}
const source = await execute('done');
const {records} = await harvest(store);
const group = classify(records, {minRuns:1,minPairs:1}).find(c => c.applyEligible && c.contract.code === 'invalid_enum_value');
const lesson = authorCandidate(group);
await appendCandidates(ws,[lesson]);
await applyCandidate(lesson,{enabled:true});
process.env.STRATUM_LEARN_DELIVER = '1';
console.log(JSON.stringify({source, success:await execute('complete'), failure:await execute('done'), pending:await execute()}));
