/** Guided runs with the real engine and real Git, where only the agents are stand-ins: a plan, tasks in folders of their own, their merge, the ship step. */
import './git-env-scrub.js';
import assert from 'node:assert/strict';

import { runGsd } from '../../lib/gsd.js';
import { home, project } from './private-build.js';
import { runGsdWithAgentFactory } from './ts-agent-harness.js';

export const SPEC = `version: 1
contracts:
  Graph:
    tasks: object[]
  PhaseResult:
    phase: string
    artifact: string
    outcome: string
    summary: string
    files_changed: string[]?
    commit_hash: string?
flows:
  entry: gsd
  gsd:
    max_rounds: 3
    input:
      featureCode: string
      gateCommands: string[]
      pre_merge_gate: string[]
    output:
      from: "\${ship_gsd.output}"
      contract: PhaseResult
    steps:
      - id: plan
        agent: claude
        do: "PLAN"
        out: Graph
      - id: execute
        after: [plan]
        fanout: { over: "\${plan.output.tasks}", dispatch: consumer, concurrency: 2, isolation: worktree, require: all, merge: sequential, steps: [{ agent: claude, do: "IMPLEMENT \${item}", out: PhaseResult }] }
      - id: execute_merge
        after: [execute]
        gate: { on_approve: ship_gsd, on_revise: execute, on_kill: null, max_rounds: 3 }
      - id: ship_gsd
        after: [execute_merge]
        agent: claude
        do: "SHIP"
        out: PhaseResult
`;
const BLUEPRINT = `# Guided work

## File Plan

| File | Action | Purpose |
|------|--------|---------|
| \`one.js\` | new | One |

## Boundary Map

### S01: One

File Plan: \`one.js\` (new)

Produces:
  one.js → one (function)

Consumes: nothing
`;

/** `after`: more steps behind the ship step, as YAML. */
export const guidedProject = (t, { codes, files = {}, after = '' }) => project(t, { codes, files: {
  'pipelines/gsd.stratum.yaml': SPEC + after, ...Object.fromEntries(codes.map((code) => [`${home(code)}/blueprint.md`, BLUEPRINT])), ...files,
} });

/**
 * @param {{id: string}[]} a.tasks  what the plan step answers
 * @param {Record<string, (dir: string) => void>} a.lane  what the agent of a task writes in its folder
 * @param {(id: string) => void} a.beside  what happens in the project while a step works
 * @param {AbortSignal} a.signal  what stops the run
 */
export async function runGuided(p, code, { tasks, lane, beside = () => {}, signal }) {
  const visits = [];
  const connectorFactory = (_type, { cwd } = {}) => ({
    async *run(prompt) {
      const id = prompt.includes('IMPLEMENT') ? prompt.match(/"id"\s*:\s*"([a-z]+)"/)[1] : 'plan';
      visits.push({ id, cwd });
      lane[id]?.(cwd);
      await beside(id);
      yield { type: 'assistant', content: JSON.stringify(id === 'plan' ? { tasks } : { phase: id, artifact: 'x', outcome: 'complete', summary: 'done' }) };
    },
    interrupt() {}, get isRunning() { return false; },
  });
  let result = null;
  let error = null;
  try {
    result = await runGsdWithAgentFactory(runGsd, code, { cwd: p.dir, connectorFactory, allowDirtyWorkspace: true, gateCommands: ['true'], preMergeGate: ['true'], signal });
  } catch (caught) { error = caught; }
  for (const { cwd } of visits) assert.notEqual(cwd, p.dir, 'no agent worked in the project');
  const [receipt] = p.receipts(code);
  return { result, error, visits, receipt, why: () => [error?.stack, receipt?.reason, JSON.stringify(result)].join('\n') };
}
