/** Plain words for the review evidence of GET /api/review-evidence (COMP-ROOM-REVIEW). A value nobody recorded reads "unknown". */

export const shortCommit = commit => String(commit ?? '').slice(0, 7);

export function whenWords(at) {
  return Number.isFinite(Date.parse(at)) ? new Date(at).toLocaleString('en-US') : 'time unknown';
}

export const countOf = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** What became of a version. A landing is never called a deployment. */
const LANDING = {
  landed: 'Landed',
  pushed: 'Pushed to a branch that is not the main one',
  partial: 'Landed in part',
  uncertain: 'Not known whether it landed',
  not_started: 'Not landed',
  not_landed: 'Did not land',
};
export const landingWords = state => LANDING[state] ?? 'Unknown';

const REPOSITORY = {
  outstanding: 'not tried yet',
  unresolved: 'started, with no answer on record',
  unconfirmed: 'sent, but not confirmed',
  succeeded: 'on the branch',
  failed: 'failed',
  refused: 'refused',
};
export const repositoryWords = state => REPOSITORY[state] ?? 'unknown';

const REPORTED = { succeeded: 'landed', failed: 'failed', refused: 'refused' };
export const reportedWords = state => REPORTED[state] ?? 'an unclear result';

const VERDICT = { pass: 'passed, nothing found', findings: 'findings', changes_requested: 'changes asked for' };
export const verdictWords = verdict => VERDICT[verdict] ?? String(verdict ?? 'unknown').replaceAll('_', ' ');
