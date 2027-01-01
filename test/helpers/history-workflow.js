import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { StratumEngine } from '@smartmemory/stratum/dist/engine/engine.js';
import { createEvaluator } from '@smartmemory/stratum/dist/eval/expr.js';

export const privateText = 'fictional-example-for-this-test';
export const workflowName = 'history-copy';

// Produce a genuine saved workflow and run with the same engine revision. No dispatch.
export async function historyWorkflow({ ws, home }) {
  const dir = join(home, '.stratum/ts/flows');
  const engine = new StratumEngine({
    stateRoot: dir, evaluator: createEvaluator(),
    connector: async () => { throw new Error('No dispatch from history fixtures'); },
    learnEgress: { enabled: () => false, drainRun: async () => {}, drainAll: async () => {}, close: async () => {} },
  });
  const spec = {
    version: 1,
    contracts: { Check: { note: 'string' } },
    flows: { entry: 'check', check: {
      input: {}, output: { from: '${review.output}', contract: 'Check' },
      steps: [{ id: 'review', do: 'Review the export. password=' + privateText, out: 'Check' }],
    } },
  };
  const { runId } = await engine.plan(spec, {}, { workspaceRoot: ws });
  mkdirSync(join(ws, 'pipelines'), { recursive: true });
  const source = join(ws, 'pipelines', workflowName + '.stratum.yaml');
  writeFileSync(source, '# saved by Compose pipeline builder\n' + YAML.stringify(spec));
  const run = join(dir, runId + '.json');
  const original = [source, run].map(file => readFileSync(file, 'utf8'));
  return { spec, runId, dir, source, run, original, read: () => [source, run].map(file => readFileSync(file, 'utf8')) };
}
