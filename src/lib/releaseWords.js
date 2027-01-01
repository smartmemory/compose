/** Plain words for the release record of GET /api/release-record (COMP-ROOM-REVIEW, B-RV). A step nobody recorded says so. */
import { checksOf, commitOnlyAt, destinationName, outdated, wentBackAt } from '../../lib/release-destinations.js';
import { shortCommit, whenWords } from './reviewWords.js';

const STEP = { reviewed: 'Reviewed', checks: 'Checks', merged: 'Merged', packed: 'Packed', published: 'Published', installed: 'Installed', served: 'Served',
  deployed: 'Deployed', read_back: 'Read back', rolled_back: 'Rolled back' };
export const stepWords = step => STEP[step] ?? step;

const STATE = { recorded: 'Recorded', failed: 'Failed', claimed: 'Claimed, no receipt', only_here: 'Only on this computer', not_recorded: 'Not recorded' };
const DONE = { reviewed: 'No open findings', checks: 'Passed', read_back: 'Answered as expected' };
const SINCE = 'Not checked since the latest deployment';
export function stateWords({ step, state, entries }) {
  if (step === 'reviewed' && state === 'failed') return 'Findings open';
  if (state === 'claimed' && entries[0]?.result === 'failed') return 'Claimed failed, no receipt';
  const words = outdated({ step, state, entries }) ? SINCE : state === 'recorded' ? DONE[step] ?? STATE.recorded : STATE[state] ?? 'Unknown';
  const failed = basis => state !== 'failed' && entries.some(e => e.result === 'failed' && e.basis === basis);
  if (failed('evidence') || (state === 'claimed' && failed('claim'))) return `${words}, failed before`;
  return failed('claim') ? `${words}, a failure is claimed` : words;
}

/** One step at one destination. Evidence that names only the commit can be that of another package, so it is said. */
export const thereWords = (step, packaged) => [stateWords(step), commitOnlyAt(step, packaged) && 'Commit only'].filter(Boolean).join(' · ');

const CHECK = { health: 'Health check', sign_in: 'Sign-in', workflow: 'Workflow' };
const CHECKED = { recorded: 'Passed', failed: 'Failed', claimed: STATE.claimed, not_recorded: 'Not checked' };
export const checkWords = ({ check, state, before }) => `${CHECK[check] ?? 'A check of an unknown kind'}: ${(CHECKED[before ?? state] ?? 'Unknown').toLowerCase()}${
  before ? ' before the latest deployment, not checked since' : ''}`;
/** Signing in and doing the work need the live system. Compose itself only asks a server which version it is. */
export const unseenWords = checks => (checks.some(c => ['sign_in', 'workflow'].includes(c.check) && c.state === 'not_recorded')
  ? 'Signing in and the workflow have to be tried on the live system. Compose does not do that by itself.' : null);

/** What failed at one destination, and whether this version was left there again. */
export function troubleWords(destination, packaged) {
  const name = destinationName(destination), failed = [
    ...destination.steps.filter(s => s.state === 'failed' && s.step !== 'read_back').map(s => stepWords(s.step)),
    ...checksOf(destination, packaged).filter(c => c.state === 'failed').map(c => CHECK[c.check] ?? 'Read back')];
  return [failed.length && `Failed at ${name}: ${failed.join(', ')}`, wentBackAt(destination) && `Rolled back at ${name}`].filter(Boolean);
}

/** Where a rollback went, and whether the service is known to work there again. */
export const wentBackWords = ({ to }) => (to ? `Went back to ${buildWords(to)}.` : 'Which version it went back to is not recorded.');
const buildWords = to => [versionWords(to).number.toLowerCase(), versionWords(to).commit, to.fingerprint && versionWords(to).package].filter(Boolean).join(', ');
export function restoredWords({ recheck }) {
  if (recheck?.state === 'passed') return `Restored. The workflow passed there again${recheck.at ? `, ${whenWords(recheck.at)}` : ''}.`;
  if (recheck?.state === 'failed') return 'Not restored. A check failed there after going back.';
  return recheck ? 'Not known to be restored. The workflow was not checked again.' : 'Unknown if the workflow was checked again.';
}

const RESULT = { reviewed: ['No open findings', 'Findings open'], checks: ['Passed', 'Failed'], read_back: ['Answered as expected', 'Failed'], tried: ['Passed', 'Failed'] };
/** Only a server that answered, and named another build than the one asked for, is a mismatch. A failed sign-in or workflow and no answer are not. */
const namedAnother = ({ check, receipt }) => !['sign_in', 'workflow'].includes(check) && Boolean(receipt?.address && !receipt.command && !receipt.work
  && (receipt.version || receipt.commit || receipt.fingerprint));
function outcomeWords(step, entry) {
  const failed = entry.result === 'failed';
  if (entry.basis === 'claim') return `Claimed: ${failed ? 'failed' : 'done'}`;
  if (step === 'read_back' && failed && namedAnother(entry)) return 'Not the expected version';
  return (RESULT[['sign_in', 'workflow'].includes(entry.check) ? 'tried' : step] ?? ['Done', 'Failed'])[failed ? 1 : 0];
}
export const resultWords = (step, entry) => (CHECK[entry.check] ? `${CHECK[entry.check]}: ` : '') + outcomeWords(step, entry) + (entry.earlier ? ', before the latest deployment' : '');

/** The commit and the package of one version. Two builds can carry the same number, so the number alone is never the name. */
export function versionWords({ version, commit, fingerprint, uncommitted }) {
  const changes = uncommitted ? ' with changes it does not have' : uncommitted === null ? ', unknown if with other changes' : '';
  return { number: version ? `Version ${version}` : 'Version unknown', commit: commit ? `commit ${shortCommit(commit)}${changes}` : 'commit unknown',
    package: fingerprint ? `package ${fingerprint.slice(0, 12)}` : 'no package recorded' };
}
export const versionLine = it => Object.values(versionWords(it)).join(', ');

const PACKAGE_FILE = { there: 'Its package file is still there.', changed: 'Its package file was changed since, so it is not that version any more.', gone: 'Its package file is no longer there.', unknown: 'Where its package file is was not recorded.' };
const lastWords = ({ unchecked, lastSeen }, place) => (unchecked ? `Last put in place on ${place}, ${whenWords(lastSeen)}. Nobody recorded a check of it there after that.`
  : `Last seen working on ${place}, ${whenWords(lastSeen)}.`);
export const goBackWords = it => [lastWords(it, it.environment === 'This computer' ? 'this computer' : it.environment), PACKAGE_FILE[it.packageFile]].join(' ');

/** What a receipt holds, as rows a person can read. */
export function receiptRows(receipt) {
  if (!receipt) return [];
  const { work, command, line, address, version, commit, fingerprint, file, checksum, checkedAt } = receipt;
  return [['Work', work], ['Command', command], ['Answer', line], ['Asked at', address], ['Version', version], ['Commit', commit], ['Package', fingerprint],
    ['File', file], ['Checksum of the file', checksum], ['Receipt checked', checkedAt && whenWords(checkedAt)]].filter(([, value]) => value);
}
