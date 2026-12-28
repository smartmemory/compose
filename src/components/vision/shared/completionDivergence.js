/**
 * completionDivergence.js — pure divergence rule for COMP-PARITY-5.
 *
 * No React/DOM imports — pure so it can be unit-tested without jsdom
 * (mirrors driftRibbonLogic.js). Compares the vision-state status (lowercase)
 * with the latest recorded completion and decides whether they diverge.
 */

/**
 * @typedef {Object} DivergenceResult
 * @property {'none'|'aligned'|'aligned-terminal'|'diverged'} kind
 * @property {boolean} diverged
 * @property {string|null} message
 */

/** The short commit id of a completion, or null when it names none (stored as zeros). */
export function completionSha(latest) {
  const sha = latest?.commit_sha_short || (latest?.commit_sha || '').slice(0, 8);
  return /[^0]/.test(sha) ? sha : null;
}

/** What the record says about its tests, in plain words. */
export function completionTests(latest) {
  if (latest.tests_pass === true) return { text: 'tests pass', tone: 'good' };
  if (latest.tests_pass === false) return { text: 'tests failed', tone: 'bad' };
  return { text: latest.tests_attested === 'not-run' ? 'no test ran' : 'test result not confirmed', tone: 'unknown' };
}

/**
 * Compute divergence between the vision-state status and the latest completion.
 *
 * @param {string|null} status   item.status (lowercase: 'complete'|'in_progress'|…)
 * @param {object|null} latest   latest completion record (getCompletions sort desc), or null
 * @returns {DivergenceResult}
 */
export function computeDivergence(status, latest) {
  const s = (status || '').toLowerCase();

  if (!latest) {
    if (s === 'complete') {
      return {
        kind: 'diverged',
        diverged: true,
        message: 'Status complete but no recorded completion (no commit-bound evidence).',
      };
    }
    return { kind: 'none', diverged: false, message: null };
  }

  // latest completion exists
  if (s === 'complete') {
    return { kind: 'aligned', diverged: false, message: null };
  }
  if (s === 'killed') {
    // deliberate terminal action after a completion — not drift
    return { kind: 'aligned-terminal', diverged: false, message: null };
  }
  const sha = completionSha(latest) ?? 'no commit by this build';
  return {
    kind: 'diverged',
    diverged: true,
    message: `Recorded complete (${sha}) but status is "${s || 'unknown'}".`,
  };
}
