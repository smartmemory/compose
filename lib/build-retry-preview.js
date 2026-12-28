/**
 * build-retry-preview: what a retry runs again, in words for the person who is asked.
 *
 * The engine works it out (`stratum_retry_preview`), `previewRetry` in build.js asks for it with the plan and the input the
 * start would use, and this module only words the answer. The shape is `contracts/build-retry-preview.schema.json`.
 */
import { createHash } from 'node:crypto';
import { STEP_LABELS, titleCase } from './constants.js';

/** Why the earlier run cannot go on, by the reason of the engine. */
const WHY_RESTART = {
  run_failed: 'The earlier run has ended as failed. An ended run cannot go on, so the retry starts from the beginning.',
  run_cancelled: 'The earlier run was stopped. A stopped run cannot go on, so the retry starts from the beginning.',
  run_completed: 'The earlier run has gone through all its steps, so the retry starts from the beginning.',
  run_budget_exhausted: 'The earlier run used up its budget. It cannot go on, so the retry starts from the beginning.',
  run_unreadable: 'The record of the earlier run cannot be read, so the retry starts from the beginning.',
  plan_changed: 'The steps of the build have changed since the earlier run, so the retry starts from the beginning.',
  input_changed: 'The task has changed since the earlier run, so the retry starts from the beginning.',
  folder_changed: 'The earlier run worked in another folder, so the retry starts from the beginning.',
  start_over: 'The earlier run cannot be taken up again, so the retry starts from the beginning.',
};
const GOES_ON = 'The earlier run is still open. The retry goes on where it stopped, and the steps that passed do not run again.';
const NEVER_BEGAN = 'The earlier attempt ended before its first step, so the retry starts from the beginning.';
const NOTHING_DONE = 'The earlier attempt failed before any step was finished, so the retry starts from the beginning.';
const RUN_GONE = 'The earlier run is no longer on this computer, so the retry starts from the beginning.';

const ONLY_IF = { failure: 'only if a step before it fails', rejected: 'only if you turn the work down', condition: 'only if its condition is met' };
const NOT_RUN = { off: 'switched off for this build', skipped: 'was skipped', failed: 'failed for good', blocked: 'waits for a step that failed for good' };

const BLOCKED = {
  already_retried: 'This attempt was already retried, or a newer one exists. Refresh the list of past builds.',
  at_work: 'Another run of this work is not finished yet, so a retry cannot start now.',
};
const UNAVAILABLE = {
  engine_too_old: 'What a retry runs again cannot be worked out: the installed Stratum is too old for it.',
  failed: 'What a retry runs again could not be worked out. Nothing was started.',
};

/** Step names as a person reads them. A step of a sub workflow names its parent first. */
const label = stepId => stepId.split('/').map(id => STEP_LABELS[id] ?? titleCase(id.replaceAll('-', '_'))).join(': ');
const labels = ids => ids.map(label);

function step({ stepId, items }) {
  return { label: label(stepId), ...(items ? { note: `${items.kept} of ${items.total} parts passed` } : {}) };
}

/** The answer of the engine in words. `reason`: why the open run could not go on, when that was asked first. */
export function retryPreviewWords(answer, { attempt, reason }) {
  const goesOn = answer.status === 'continue';
  const { known, runId } = answer.previousRun;
  // A failed attempt with nothing done has its run closed by Compose. Nobody stopped it.
  const nothingDone = reason === 'run_cancelled' && attempt.status === 'failed' && answer.invalidated.length === 0;
  const why = goesOn ? GOES_ON : nothingDone ? NOTHING_DONE : WHY_RESTART[reason] ?? (runId ? RUN_GONE : NEVER_BEGAN);
  const taskKnown = typeof attempt.task === 'string';
  const body = {
    goesOn,
    why,
    runAgain: answer.runAgain.map(step),
    conditional: answer.conditional.map(entry => ({ ...step(entry), when: ONLY_IF[entry.onlyIf] })),
    notRun: answer.notRun.map(entry => ({ ...step(entry), why: NOT_RUN[entry.reason] })),
    kept: answer.kept.map(step),
    // null is "unknown": there was a run and nobody can read what it had recorded.
    invalidated: known || !runId ? answer.invalidated.map(step) : null,
    joins: answer.joins.map(join => ({ label: label(join.stepId), has: labels(join.has), needs: labels(join.needs), without: labels(join.without) })),
    reopens: answer.reopens.map(entry => ({ label: label(entry.stepId), steps: labels(entry.steps) })),
    notes: taskKnown ? [] : ['The task of the earlier attempt was not recorded. The retry uses the description in the folder of this work.'],
  };
  return { state: 'ready', digest: createHash('sha256').update(JSON.stringify([answer.digest, body])).digest('hex'), ...body };
}

/** A retry that cannot start now, and why. */
export const blockedPreview = reason => ({ state: 'blocked', why: BLOCKED[reason] });

/** Nobody can say what the retry would do. It is said, not guessed. */
export const unavailablePreview = reason => ({ state: 'unavailable', why: UNAVAILABLE[reason] });

/** The start found another answer than the one the person saw. Nothing was started. */
export function previewChanged(preview) {
  const text = preview.state === 'ready' ? 'What it runs again has changed since you looked. Nothing was started.' : preview.why;
  return Object.assign(new Error(`Refusing to start the retry. ${text}`), { code: 'RETRY_PREVIEW_CHANGED', preview });
}
