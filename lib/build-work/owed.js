/**
 * What a run still owes when only its save was refused: the steps and approvals behind the save, and the health verdict.
 * It is written down before the save. A later merge settles it, or says what is missing. No agent runs for it.
 */
import { join } from 'node:path';
import { evaluatePolicy } from '../../server/policy-evaluator.js';
import { settingOrStrict } from '../project-rules.js';
import { dependencies } from '../routing-gates.js';
import { WorkHeld } from './held.js';

const names = list => list.map(name => '“' + name + '”').join(', ');

// 1. What is owed

/** Every step the run still had to reach, in the order of the pipeline. `done` counts only for steps that do not follow the save. */
function openSteps(steps, saveId, done) {
  const byId = new Map(steps.map(step => [step.id, step]));
  const before = new Set();
  const walk = id => { for (const next of byId.has(id) ? dependencies(byId.get(id)) : []) if (!before.has(next)) { before.add(next); walk(next); } };
  walk(saveId);
  const after = new Set([saveId]);
  const follows = step => dependencies(step).some(id => after.has(id)) || steps.some(gate => after.has(gate.id) && gate.gate?.on_approve === step.id);
  for (let size = 0; size !== after.size;) {
    size = after.size;
    for (const step of steps) if (follows(step)) after.add(step.id);
  }
  // The engine skips a repair step that nothing led to, and one that is switched off.
  const repairs = new Set(steps.map(step => step.on_fail).filter(Boolean));
  return steps.filter(step => step.id !== saveId && !before.has(step.id) && !repairs.has(step.id) && String(step.when) !== 'false' &&
    (after.has(step.id) || !done.includes(step.id)));
}

/** `approvals` need a person, `auto` are the ones the rules of the project answer, `steps` is work that nobody did. */
export function owedSteps({ spec, saveId = 'ship', done = [], settings = {}, profiles = {} }) {
  const flow = spec?.flows?.[spec.flows.entry];
  const owed = { approvals: [], auto: [], steps: [] };
  for (const step of openSteps(flow?.steps ?? [], saveId, done)) {
    if (!step.gate) { owed.steps.push(step.id); continue; }
    // A gate that decides from the results of the run cannot be asked without the run. A person answers instead.
    const decides = profiles?.[step.id]?.decide_from || profiles?._costCeiling?.gates?.includes(step.id);
    owed[decides || evaluatePolicy(settings, step.id).mode === 'gate' ? 'approvals' : 'auto'].push(step.id);
  }
  return owed;
}

// 2. Settle it before a merge

/** The score is the one of the run, the limit is the one of today: a person may have changed it since. */
export function requireHealth(work) {
  const health = work.ready.owed?.health;
  if (!health) return;
  const limit = settingOrStrict(join(work.project, '.compose', 'data'), saved => saved.health?.gate_threshold ?? null, health.limit ?? null);
  if (typeof limit !== 'number' || (typeof health.score === 'number' && health.score >= limit)) return;
  const said = typeof health.score === 'number' ? 'The health score of this build is ' + health.score + ' of 100'
    : 'The health score of this build was not measured' + (health.problem ? ' (' + health.problem + ')' : '');
  throw new WorkHeld(said + ', and this project asks for at least ' + limit + '. Nothing was merged. Start the build again, or change the lowest quality score in the settings and merge again.',
    { hold: { kind: 'health' } });
}

/** What the person says yes to besides the version itself. Empty when the run reached its end. */
export function owedWords({ approvals = [], steps = [] } = {}) {
  if (!approvals.length && !steps.length) return '';
  return 'The save was refused before this build reached its end. ' +
    (approvals.length ? 'Its approval ' + names(approvals) + ' was never asked. ' : '') +
    (steps.length ? 'Its ' + (steps.length > 1 ? 'steps ' : 'step ') + names(steps) + ' never ran, and a merge does not run ' + (steps.length > 1 ? 'them' : 'it') +
      '. Do by hand what you need from ' + (steps.length > 1 ? 'them. ' : 'it. ') : '');
}

export const owedNames = ({ approvals = [], steps = [] } = {}) => [...approvals, ...steps];

/** The receipt after the debt is settled: what was owed, how it ended, for which version. */
export function settled(ready, commit) {
  const { owed, ...rest } = ready;
  if (!owed) return rest;
  if (owed.auto?.length) console.log('[build] The rules of this project answer the approval ' + names(owed.auto) + ' by themselves. It is not asked again.');
  return { ...rest, settled: { ...owed, commit, at: new Date().toISOString() } };
}
