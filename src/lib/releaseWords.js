/** Plain words for the release record of GET /api/release-record (COMP-ROOM-REVIEW, B-RV). A step nobody recorded says so. */
import { shortCommit, whenWords } from './reviewWords.js';

const STEP = { reviewed: 'Reviewed', checks: 'Checks', merged: 'Merged', packed: 'Packed', installed: 'Installed', served: 'Served',
  deployed: 'Deployed', read_back: 'Read back', rolled_back: 'Rolled back' };
export const stepWords = step => STEP[step] ?? step;

const STATE = { recorded: 'Recorded', failed: 'Failed', claimed: 'Claimed, no receipt', only_here: 'Only on this computer', not_recorded: 'Not recorded' };
const DONE = { reviewed: 'No open findings', checks: 'Passed', read_back: 'Answered as expected' };
export function stateWords({ step, state, entries }) {
  if (step === 'reviewed' && state === 'failed') return 'Findings open';
  if (state === 'claimed' && entries[0]?.result === 'failed') return 'Claimed failed, no receipt';
  const words = state === 'recorded' ? DONE[step] ?? STATE.recorded : STATE[state] ?? 'Unknown';
  const failed = basis => state !== 'failed' && entries.some(e => e.result === 'failed' && e.basis === basis);
  if (failed('evidence') || (state === 'claimed' && failed('claim'))) return `${words}, failed before`;
  return failed('claim') ? `${words}, a failure is claimed` : words;
}

/** The commit and the package of one version. Two builds can carry the same number, so the number alone is never the name. */
export function versionWords({ version, commit, fingerprint, uncommitted }) {
  const changes = uncommitted ? ' with changes it does not have' : uncommitted === null ? ', unknown if with other changes' : '';
  return { number: version ? `Version ${version}` : 'Version unknown', commit: commit ? `commit ${shortCommit(commit)}${changes}` : 'commit unknown',
    package: fingerprint ? `package ${fingerprint.slice(0, 12)}` : 'no package recorded' };
}
export const versionLine = it => Object.values(versionWords(it)).join(', ');

const PACKAGE_FILE = { there: 'Its package file is still there.', changed: 'Its package file was changed since, so it is not that version any more.', gone: 'Its package file is no longer there.', unknown: 'Where its package file is was not recorded.' };
export const goBackWords = it => [`Last seen working on ${it.environment === 'This computer' ? 'this computer' : it.environment}, ${whenWords(it.lastSeen)}.`, PACKAGE_FILE[it.packageFile]].join(' ');

/** What a receipt holds, as rows a person can read. */
export function receiptRows(receipt) {
  if (!receipt) return [];
  const { work, command, line, address, version, commit, fingerprint, file, checksum, checkedAt } = receipt;
  return [['Work', work], ['Command', command], ['Answer', line], ['Asked at', address], ['Version', version], ['Commit', commit], ['Package', fingerprint],
    ['File', file], ['Checksum of the file', checksum], ['Receipt checked', checkedAt && whenWords(checkedAt)]].filter(([, value]) => value);
}
