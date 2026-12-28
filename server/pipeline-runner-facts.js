/**
 * pipeline-runner-facts.js: which runner, account, model and tools each step of a saved workflow would use
 * (COMP-ROOM-FLEET, B-RC).
 *
 * Stratum owns the lookup (`stratum query runners`, starts no agent and costs nothing). This file only says
 * what Compose would hand each step: the agent and the settings beside the workflow, and where they come from.
 * What nobody can tell yet has no facts and a note in plain words.
 */
import YAML from 'yaml';
import { preflightPipelineProfiles, resolveConsumerProfile } from '../lib/pipeline-profiles.js';
import { tsCompatibilityOf } from '../lib/pipeline-compat.js';
import { resolvePlanSpecValues } from '../lib/stratum-mcp-client.js';
import { standInInputs } from './pipeline-check.js';

const NOTES = {
  gate: 'A person decides here, no agent runs.',
  decided: 'The answer of an earlier step decides here, no agent runs.',
  run: 'Another flow runs here, its steps have their own agents.',
  evaluate: 'A command runs here, no agent.',
  set: 'Values are set here, no agent runs.',
  chosenAtStart: 'The agent is chosen when the workflow starts.',
  perItem: 'Each item may choose a stronger or a faster model.',
};
/** What a build starts these with when nobody chooses. A saved profile is checked against it. */
const USUAL_AGENTS = { implementer_agent: 'claude', reviewer_agent: 'codex' };
const chosenAtStart = (agent) => typeof agent === 'string' && agent.startsWith('$.');

function withoutAgent(step, profile) {
  if (step.gate) return profile?.decide_from ? NOTES.decided : NOTES.gate;
  for (const kind of ['run', 'evaluate', 'set']) if (step[kind] !== undefined) return NOTES[kind];
  return null;
}

/** What Compose hands a stage at its start. The same rules as its two ways of starting an agent. */
function requestOf(step, written, resolution, layer) {
  const agent = resolution.provider;
  const request = { agent, ownProcessGroup: true, from: { runner: layer === 'flow' && written === undefined ? 'default' : layer } };
  const give = (key, value, origin) => { if (value !== null && value !== undefined) { request[key] = value; request.from[origin] = layer; } };
  give('model', resolution.modelID, 'model');
  give('effort', resolution.effort, 'effort');
  if (agent === 'claude') {
    give('allowedTools', resolution.allowedTools, 'tools');
    give('disallowedTools', resolution.disallowedTools, 'tools');
    if (step.fanout?.isolation === 'none') request.exactTools = true;
  } else {
    request.sandboxMode = step.fanout?.isolation === 'none' ? 'read-only' : 'workspace-write';
    if (step.fanout) request.from.access = 'flow';
  }
  return request;
}

/** One row per stage of every step: { flow, step, stage, agent, request } or { ..., note }. */
export function stagesOf(text, profiles = {}) {
  const raw = YAML.parse(text);
  const effective = resolvePlanSpecValues(raw, { ...standInInputs(raw), ...USUAL_AGENTS });
  const { normalized } = preflightPipelineProfiles(profiles, effective);
  const rows = [];
  for (const [flow, body] of Object.entries(raw.flows ?? {})) {
    (body?.steps ?? []).forEach((step, index) => {
      const profile = normalized[step.id];
      const note = withoutAgent(step, profile);
      const stages = note ? [step] : step.fanout?.steps ?? [step];
      const planned = effective.flows[flow].steps[index];
      const saved = Object.hasOwn(normalized, step.id);
      stages.forEach((stage, at) => {
        const row = { flow, step: step.id, stage: at, agent: stage.agent ?? null };
        if (note) return rows.push({ ...row, note });
        if (stage.gate || ['run', 'evaluate', 'set'].some((kind) => stage[kind] !== undefined)) {
          return rows.push({ ...row, note: withoutAgent(stage) });
        }
        if (!saved && chosenAtStart(stage.agent)) return rows.push({ ...row, note: NOTES.chosenAtStart });
        const resolution = resolveConsumerProfile(saved ? profile : stage.agent ?? 'claude', {});
        return rows.push({ ...row, request: requestOf(planned, stage.agent, resolution, saved ? 'profile' : 'flow'),
          ...(profile?.tier_from ? { note: NOTES.perItem } : {}) });
      });
    });
  }
  return rows;
}

/**
 * @param {{ text: string, readProfiles?: () => object, cwd: string, queryRunners: (request: object) => Promise<object> }} input
 * @returns {Promise<{ lookedUpAt: string|null, why?: string, flows: Record<string, Record<string, object[]>> }>}
 *   per flow and step a list of stages `{ stage, agent, facts: object|null, note? }`; `why` when nothing could be looked up.
 */
export async function runnerFactsOf({ text, readProfiles = () => ({}), cwd, queryRunners }) {
  const nothing = (why) => ({ lookedUpAt: null, why, flows: {} });
  if (!tsCompatibilityOf(text).compatible) {
    return nothing('This workflow is written in an older format, which cannot be started here.');
  }
  let rows;
  try {
    rows = stagesOf(text, readProfiles());
  } catch (error) {
    console.warn(`WARNING pipeline-runner-facts: the agents of a workflow could not be read: ${error?.code ?? error?.name}`);
    return nothing('The agents of this workflow cannot be read. Check the names of the agents in it.');
  }
  const asked = rows.flatMap((row, index) => (row.request ? [{ id: String(index), ...row.request }] : []));
  const answer = asked.length ? await queryRunners({ cwd, steps: asked }) : { lookedUpAt: null, steps: [] };
  if (!Array.isArray(answer?.steps)) {
    console.warn(`WARNING pipeline-runner-facts: Stratum answered ${answer?.error?.code ?? 'nothing usable'}`);
    return nothing('The installed Stratum could not look this up. Updating Stratum may help.');
  }
  const facts = new Map(answer.steps.map((step) => [step.id, step.facts]));
  const flows = {};
  rows.forEach(({ flow, step, stage, agent, request, note }, index) => {
    ((flows[flow] ??= {})[step] ??= []).push({ stage, agent, facts: request ? facts.get(String(index)) ?? null : null, ...(note ? { note } : {}) });
  });
  return { lookedUpAt: answer.lookedUpAt, flows };
}
