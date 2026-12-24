/**
 * pipeline-check.js: Stratum's own check of a workflow before Compose saves or approves it
 * (COMP-V2-ACCEPTANCE-FIXES-1 N5).
 *
 * The judge is the engine's `validateSpec`, the one a run and the pipeline builder's Save use. There is no
 * second validator here: this file only prepares the text the way a run does, and puts the engine's answer
 * into words with the place in them.
 *
 * Three answers of `checkWorkflow`:
 *   { ok: true, checked: true }            the engine accepts it
 *   { ok: true, checked: false, why }      nobody could check it, the caller has to say so
 *   { ok: false, error, errors }           the engine refuses it, `errors` is [{ place, message }]
 */
import YAML from 'yaml';
import { resolvePlanSpecValues } from '../lib/stratum-mcp-client.js';
import { tsCompatibilityOf } from '../lib/pipeline-compat.js';
import { loadValidator, resolveStratumEngineDist } from './stratum-spec-routes.js';

// ---------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------

/**
 * Roles a run fills in at its start (`agent: $.input.reviewer_agent`, shipped in build and review-fix) are
 * literals to the engine. Any known agent stands in for them, but only for an input a flow declares: another
 * name stays undefined and is refused.
 */
export function standInInputs(spec) {
  const inputs = {};
  for (const flow of Object.values(spec?.flows ?? {})) {
    for (const name of Object.keys(flow?.input ?? {})) if (/agent$/.test(name)) inputs[name] = 'claude';
  }
  return inputs;
}

function validateLikeARun(validateSpec, text) {
  const spec = YAML.parse(text);
  let prepared = spec;
  try {
    prepared = resolvePlanSpecValues(spec, standInInputs(spec));
  } catch (error) {
    // "runtime agent for step x must resolve to ..." names its place. Any other error is a malformed
    // workflow, which the engine describes better than we do.
    if (/^runtime /.test(error?.message ?? '')) return { ok: false, errors: [{ path: '', message: error.message }] };
  }
  return validateSpec(prepared);
}

/** The `stratumClient` of the pipeline routes. Null when no built engine is there. */
export function createEngineCheck({ engineDist = resolveStratumEngineDist() } = {}) {
  if (!engineDist) return null;
  const load = loadValidator(engineDist);
  return {
    async validate(text) {
      const verdict = validateLikeARun(await load(), text);
      return verdict.ok ? { valid: true } : { valid: false, errors: verdict.errors };
    },
  };
}

// ---------------------------------------------------------------------------
// The answer in words
// ---------------------------------------------------------------------------

const FIELD_WORDS = {
  after: 'depends on', depends_on: 'depends on', do: 'instruction', out: 'output contract', ensure: 'check',
  expr: '', on_fail: 'on fail', with: 'inputs', when: 'condition',
};
const PLAIN_MESSAGES = {
  ROUTING_CYCLE: 'the steps wait for each other in a circle',
  E2_FIELD_FOR_KIND: 'this kind of step does not have this field',
  E2_CONSTRUCT_MIX: 'a step does exactly one of: do, set, gate, fanout, run, evaluate',
  E2_UNKNOWN_FIELD: 'a workflow has no field with this name here',
};

/** "flows.main.steps[1].after[0]" -> 'step "join", depends on 1' (the flow is named when there are several). */
export function placeOf(spec, path) {
  const keys = String(path ?? '').split(/[.[\]]+/).filter(Boolean);
  const flowCount = Object.keys(spec?.flows ?? {}).filter((name) => name !== 'entry').length;
  const words = [];
  let fields = [];
  let node = spec;
  keys.forEach((key, i) => {
    node = node?.[key];
    const before = keys[i - 1];
    if (i === 1 && keys[0] === 'flows') {
      if (flowCount > 1 || keys[2] !== 'steps') words.push(`flow "${key}"`);
    } else if (before === 'steps' && /^\d+$/.test(key)) {
      words.push(node?.id ? `step "${node.id}"` : `inner step ${Number(key) + 1}`);
      fields = [];
    } else if (key !== 'flows' && key !== 'steps') {
      fields.push(/^\d+$/.test(key) ? String(Number(key) + 1) : FIELD_WORDS[key] ?? key);
    }
  });
  return [...words, fields.filter(Boolean).join(' ')].filter(Boolean).join(', ');
}

const MAX_SHOWN = 5;

function refusal(text, engineErrors) {
  const spec = YAML.parse(text);
  const errors = (engineErrors?.length ? engineErrors : [{ message: 'no reason given' }]).map((e) => ({
    place: placeOf(spec, e.path),
    message: PLAIN_MESSAGES[e.code] ?? PLAIN_MESSAGES[e.message] ?? String(e.message),
  }));
  const lines = errors.slice(0, MAX_SHOWN).map((e) => (e.place ? `${e.place}: ${e.message}` : e.message));
  if (errors.length > MAX_SHOWN) lines.push(`and ${errors.length - MAX_SHOWN} more`);
  return { ok: false, error: `This workflow cannot run. ${lines.join('. ')}.`, errors };
}

/** @param {string} text parseable YAML  @param {{ validate(text: string): Promise<object> } | null} client */
export async function checkWorkflow(text, client) {
  const compat = tsCompatibilityOf(text);
  if (!compat.compatible) {
    return { ok: true, checked: false, why: compat.version === null
      ? 'it does not say which format it is written in (version: 1)'
      : 'it is written in an older format, which cannot be checked or started here' };
  }
  if (typeof client?.validate !== 'function') return { ok: true, checked: false, why: 'the workflow check is not installed' };
  let result;
  try {
    result = await client.validate(text);
  } catch (error) {
    console.warn(`WARNING pipeline-check: the engine's check could not run, nothing was checked: ${error?.message ?? error}`);
    return { ok: true, checked: false, why: 'the workflow check could not be reached' };
  }
  if (result?.valid !== true) return refusal(text, result?.errors ?? (result?.error ? [{ message: String(result.error) }] : []));
  return { ok: true, checked: true };
}
