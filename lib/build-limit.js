/**
 * build-limit.js: what the limit of a feature means for a run that is about to start a step.
 *
 * Asked again before every step, so a limit that is set, raised or removed while a build runs counts from the next step on.
 * "warn" (the default) never holds anything. "stop" holds the next step; what already runs ends by itself.
 */
import { join } from 'node:path';
import { featureMoney, reachedText, stopReason, unsureText } from './feature-budget.js';
import { settingOrStrict } from './project-rules.js';

/** The status of a build that waits for a person to raise or remove the limit. It is open, like one that waits at a gate. */
export const LIMIT_REACHED = 'limit_reached';

/** A budget continuation only applies to the exact paused run the operator saw. */
export function pausedHere(active, mode, flowId) {
  return Boolean(flowId && active?.flowId === flowId && active.status === LIMIT_REACHED &&
    (active.mode ?? 'feature') === mode);
}

export const PAUSE_CHANGED = 'This build has changed since you looked. Nothing was started. Look at the current build and try again.';

/** A start that would run no step. The words "Refusing to start" are read by the start route, which answers 409. */
export class StartAtLimitRefused extends Error {
  constructor(reason) {
    super(`Refusing to start: ${reason}`);
    this.name = 'StartAtLimitRefused';
    this.code = 'BUDGET_LIMIT_REACHED';
  }
}

/**
 * May the next step of this feature start?
 * @returns {{stop: string|null, warning: string|null}} `stop` the reason it may not, `warning` what to say while it goes on
 */
export function limitNow(projectRoot, featureCode) {
  const rule = settingOrStrict(join(projectRoot, '.compose', 'data'), (settings) => settings.budget?.at_ceiling ?? 'warn', 'stop');
  let money;
  try { money = featureMoney(projectRoot, featureCode, { budget: { at_ceiling: rule } }); } catch (error) {
    console.warn(`[budget] WARNING: the limits of the features could not be read (${error.code ?? error.message})`);
    const text = 'The limit of this feature cannot be read.';
    return rule === 'stop'
      ? { stop: `${text} No new step starts. Repair the budget record of the project, then start the build again to go on.`, warning: null }
      : { stop: null, warning: `${text} The build goes on without it.` };
  }
  return { stop: stopReason(money), warning: reachedText(money) ?? unsureText(money) };
}

/** `limitNow` for the steps of one run. The warning is said once. Returns the reason to hold, or null. */
export function limitWatch(projectRoot, featureCode, say) {
  let said = false;
  return () => {
    const { stop, warning } = limitNow(projectRoot, featureCode);
    if (!stop && warning && !said) { said = true; say(warning); }
    return stop;
  };
}

/** Refuse a start at the limit. A build that is still open may go on: a person can decide its gate, and its next step is held. */
export function refuseStartAtLimit(projectRoot, featureCode, active) {
  if (active?.featureCode === featureCode && ['running', 'waiting_gate'].includes(active.status)) return;
  const { stop } = limitNow(projectRoot, featureCode);
  if (stop) throw new StartAtLimitRefused(stop);
}
