/**
 * buildWork.js: what a page says about the private copies builds work in, and the requests about them (docs/private-builds.md).
 *
 * Three facts stay apart: where the copy is (phase), how the run ended (result) and whether the work is in the project (delivery).
 * None of them says that the item is done or approved.
 */
import { wsFetch } from './wsFetch.js';
import { withComposeToken } from './compose-api.js';
import { isNotPaired } from './stopBuild.js';
import { mergeTestWords } from '../../lib/merge-test-words.js';

const NONE = [];

// 1. Words

export const shortCommit = (commit) => (typeof commit === 'string' ? commit.slice(0, 7) : '');
export const countWords = (n, one, many = one + 's') => n + ' ' + (n === 1 ? one : many);

const PHASE_WORDS = {
  creating: 'Preparing', setup: 'Preparing', 'setup-failed': 'Not started', working: 'Building', running: 'Building',
  paused: 'Waiting for you', sealing: 'Saving the result', sealed: 'Saved, not merged', checking: 'Checking the saved version',
  checked: 'Checks finished', delivering: 'Merging', retained: 'Kept, not merged', removing: 'Being deleted',
};

/** Where the work of one build is. `tone`: busy, wait (a person is needed), merged or gone. */
export function workState(work) {
  if (work.phase === 'unreadable') return { word: 'Record cannot be read', tone: 'wait' };
  if (work.delivery) return { word: 'Merged', tone: 'merged' };
  if (work.discarded) return { word: 'Discarded, nothing merged', tone: 'gone' };
  if (work.reclaimed) return { word: work.result === 'complete' ? 'Nothing changed, cleaned up' : 'Never used, cleaned up', tone: 'gone' };
  if (work.phase === 'removed') return { word: 'Cleaned up, nothing merged', tone: 'gone' };
  if (!work.folder && !work.live) return { word: 'Folder missing', tone: 'wait' };
  if (work.interrupted) return { word: 'Interrupted, not merged', tone: 'wait' };
  if (work.testSlot) return { word: 'Waiting for a test slot', tone: 'busy' };
  const word = PHASE_WORDS[work.phase] ?? 'Not merged';
  return { word, tone: work.live ? 'busy' : 'wait' };
}

const RESULT_WORDS = {
  running: 'The run has not ended.', paused: 'The run waits for a decision.', complete: 'The run ended well.', failed: 'The run failed.',
  aborted: 'The run was stopped.', killed: 'The run was ended at an approval.',
};
export const resultWords = (work) => (work.interrupted && work.result === 'running' ? 'The program ended before the run did.'
  : RESULT_WORDS[work.result] ?? (work.phase === 'setup-failed' ? 'No agent ran.' : null));

/** Its tests wait for other tests on this computer. Says since when and how long, or null. */
export function slotWords({ testSlot }, now = Date.now()) {
  if (!testSlot) return null;
  const since = new Date(testSlot.waitingSince);
  const waited = Math.max(0, Math.floor((now - since) / 60_000));
  return 'Waits for a test slot since ' + since.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' (' + countWords(waited, 'minute') + '). No test runs until this computer has one free.';
}

/** The copy itself after the build: still there, or cleaned up. Said beside the merge, because neither proves the other. */
export function cleanupWords(work) {
  if (!work.delivery) return null;
  return work.phase === 'removed' || !work.folder ? 'Its copy is cleaned up.' : 'Its copy is still there and will be cleaned up.';
}

const NAMED = 5;
const named = (some) => some.files.slice(0, NAMED).join(', ') + (some.count > NAMED ? ' and ' + (some.count - NAMED) + ' more' : '');

/** Files that nobody reviewed in this form, because the project's commit hook wrote them when the result was saved. */
export const hookWords = ({ hook, delivery }) => (hook ? 'After the review a commit hook of the project changed ' + named(hook) + '.'
  + (hook.unchecked && !delivery ? ' That version is checked again before it is merged.' : '') : null);

/** An agent worked in this build and nothing kept its commands out of the project. For a copy and for a build record. */
export const unprotectedWords = ({ writeProtection }) => (writeProtection?.status === 'off'
  ? 'Devin worked in this build without the protection of your original project. You allowed that in Settings. Look at your own files before you trust the result.' : null);

/** A merged build whose item is not complete. The merge alone never says that the item is done. */
export const openItemWords = ({ delivery, completion }) => (delivery && completion?.held
  ? 'The item itself stays open.' + (completion.reason ? ' ' + completion.reason : '') : null);

/** Commits and checks in one line. Only what the receipt proves. */
export function factsOf(work) {
  if (work.phase === 'unreadable') return [];
  return [
    'From ' + work.branch + ' at ' + shortCommit(work.base),
    work.seal && 'Saved as ' + shortCommit(work.seal.commit) + (work.seal.files ? ' (' + countWords(work.seal.count, 'file') + ')' : ''),
    work.checks === 'running' && !work.testSlot && 'Tests are running on the saved revision',
    work.checks === 'passed' && 'Combined version checked',
    work.checks === 'no-signal' && 'Combined version put together, no test result for it',
    work.delivery && 'Merged as ' + shortCommit(work.delivery.commit),
    mergeTestWords(work.delivery?.testDecision),
  ].filter(Boolean);
}

/** Still a person's business: not merged, not deleted, and no program at work in it. */
export const isKept = (work) => work.phase === 'unreadable' || (!work.live && !work.delivery && work.phase !== 'removed' && !work.discarded);
/** Its folder still takes room, or somebody has to look at it. */
export const isOpenWork = (work) => work.live || isKept(work) || (Boolean(work.delivery) && work.folder && work.phase !== 'removed');

/** Why the yes to a version is asked. `hold.owed` are the approvals and steps the run never reached, because its save was refused. */
function approvalWords({ hold, seal }) {
  const version = shortCommit(hold.commit) + ' needs your approval before it is merged.';
  const authority = hold.authority ? 'Review who may answer owner questions. ' : '';
  if (hold.withoutTests) {
    const owed = hold.owed?.length ? 'Review outstanding steps (' + hold.owed.join(', ') + '). ' : '';
    const retry = hold.testPath ? 'Check ' + hold.testPath + ' and retry with a test command' : 'Retry after fixing the test setup';
    return authority + owed + retry + ', or approve ' + shortCommit(hold.commit) + ' on the basis that no tests ran.';
  }
  if (hold.owed?.length) return authority + 'The save was refused before this build reached its end. Still open: ' + hold.owed.join(', ') + '. The version ' + version;
  if (hold.authority) return authority + 'The version ' + version;
  return (hold.commit === seal?.commit ? 'The build folder changed since the review. The version ' : 'Your branch has moved since the review. The combined version ') + version;
}

/** What a person can do now, in one or two sentences. */
export function nextStep(work) {
  if (work.phase === 'unreadable') return 'Look at ' + work.file + ' in .compose/data/build-work of the project. The folder it belongs to stays untouched.';
  if (work.testSlot) return 'Compose goes on by itself when a slot is free.' + (work.testSlot.stop ? '' : ' To end the wait, stop the build where it was started.');
  if (work.live) return 'Compose is at work here.';
  if (openItemWords(work)) return 'Settle what keeps the item open. The work of this build is merged.';
  if (work.delivery) return 'Nothing to do. Compose cleans up the copy when the project is opened again.';
  if (work.phase === 'removing' && work.refused.discard) return 'Open the project again. Compose then finishes deleting the copy.';
  if (work.busy) return work.refused.integrate;
  if (!work.folder) return 'The folder was moved or deleted outside Compose. Put it back at this place to use it.';
  if (work.hold?.kind === 'approval') return approvalWords(work);
  if (work.hold?.timedOut) return 'Check the saved copy. Merge it again if the tests can finish within the time limit.';
  if (work.hold?.kind === 'health') return 'Start the build again, or change the lowest quality score in Settings and merge this one again.';
  if (work.phase === 'paused') return 'Answer the question of this build. It then goes on in this copy.';
  if (work.phase === 'setup-failed') return 'Nothing was built. Remove the cause and start the build again, then discard this copy.';
  if (work.refused.integrate) return work.refused.integrate + (work.refused.discard ? '' : ' Open it to keep what is useful, start the build again, or discard it.');
  if (work.conflict) {
    return 'Settle ' + work.conflict.files.join(', ') + ' in the copy, commit the merge there, then retry the integration.';
  }
  if (work.inputsChanged) {
    return 'Read the change in ' + work.inputsChanged.join(', ') + '. A retry accepts it and merges the result that was built from the earlier text.';
  }
  return 'Remove the reason above, then retry the integration.';
}

export const conflictWords = ({ conflict }) => (conflict
  ? 'This build has ' + shortCommit(conflict.ours) + ', your project has ' + shortCommit(conflict.theirs) + '.' : null);

const UNITS = ['KB', 'MB', 'GB', 'TB'];
export function sizeWords(bytes) {
  if (!Number.isFinite(bytes)) return 'size unknown';
  let size = bytes / 1024;
  let unit = 0;
  while (size >= 1024 && unit < UNITS.length - 1) { size /= 1024; unit += 1; }
  return (size >= 10 || unit === 0 ? Math.round(size) : size.toFixed(1)) + ' ' + UNITS[unit];
}

/** "3 builds are not merged · 1.2 GB on disk", or null when no copy is open. `sizes` may still be on its way. */
export function openWorkWords(work, sizes) {
  const open = work.filter(isOpenWork);
  if (!open.length) return null;
  const kept = open.filter(isKept).length;
  const count = kept ? countWords(kept, 'build is', 'builds are') + ' not merged' : countWords(open.length, 'build copy', 'build copies');
  if (!sizes) return count;
  return count + ' · ' + sizeWords(sizes.bytes) + ' on disk' + (sizes.unread ? ', ' + countWords(sizes.unread, 'folder') + ' could not be measured' : '');
}

// 2. Which copy belongs to which attempt

/** An attempt is named by its folder id, else by its run. The code alone never links them: one item has many attempts. */
export const workOf = (build, work) => (build && work ? work.find((row) => row.id && (row.id === build.workspace?.id))
  ?? work.find((row) => row.flowId && row.flowId === build.flowId) : null) ?? null;

/** A run that ended well still needs a person while its work is not in the project, or while its item stays open. It is not listed as complete. */
export function withWork(build, work) {
  const copy = workOf(build, work);
  if (!copy) return build;
  return { ...build, copy, ...(!copy.live && (!copy.delivery || copy.completion?.held) && { completionHeld: true }) };
}

// 3. Requests

export class WorkRefused extends Error {
  constructor(message, { work = null, notPaired = false, unknown = false } = {}) {
    super(message);
    Object.assign(this, { name: 'WorkRefused', work, notPaired, unknown });
  }
}

async function read(path, what) {
  const res = await wsFetch('/api/build/' + path);
  const said = await res.json().catch(() => null);
  if (!res.ok || !said) throw new WorkRefused(said?.error || what + ' could not be read.');
  return said;
}

export async function fetchBuildWork() {
  const said = await read('work', 'The build folders');
  if (!Array.isArray(said.work)) throw new WorkRefused('The build folders could not be read.');
  return said.work;
}
export async function fetchWorkSizes() {
  const said = await read('work-sizes', 'The size of the build folders');
  if (!said.sizes) throw new WorkRefused('The size of the build folders could not be read.');
  return said;
}
export const fetchWorkContents = (id) => read('work/' + encodeURIComponent(id) + '/contents', 'What this folder holds');
/** What a start would use now, or why no copy can be made: `{state: 'ready' | 'held'}`. `mode` = the kind of build. Starts nothing. */
export async function fetchWorkStart(mode) {
  const said = await read('work-start' + (mode ? '?mode=' + encodeURIComponent(mode) : ''), 'What a start would use');
  // An answer without its lists comes from no server of this version. The start itself checks again, so the page says "unknown".
  const whole = said.state === 'held' || (said.state === 'ready' && Array.isArray(said.kept) && Array.isArray(said.settings));
  if (!whole) throw new WorkRefused('What a start would use could not be read.');
  return said;
}

async function ask(work, action, body, lost, inspection) {
  let res;
  let said = null;
  try {
    res = await wsFetch('/api/build/work/' + encodeURIComponent(work.id) + '/' + action, {
      method: 'POST',
      headers: withComposeToken({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ ...body, expected: { phase: work.phase, updatedAt: work.updatedAt, ...inspection } }),
    });
    said = await res.json().catch(() => null);
  } catch (error) {
    if (error.name === 'ProjectLeft' || error.notSubmitted) throw error;
    console.warn('[build] WARNING no answer to ' + action + ':', error);
  }
  if (res?.ok && said?.ok) return said;
  if (res && isNotPaired(res.status)) throw new WorkRefused('This browser is not paired with Compose, so it cannot change a build.', { notPaired: true });
  if (res && !res.ok && said?.error) throw new WorkRefused(said.error, { work: said.work ?? null });
  throw new WorkRefused(lost, { unknown: true });
}

/** Merges the saved result again. No agent runs. `approve` is the combined commit the person was shown. */
export const integrateWork = (work, approve = null, inspection) => ask(work, 'integrate', approve ? { approve } : {},
  'Compose did not answer, so it is not known whether the work was merged. Look at its state below before you try again.', inspection);
export const discardWork = (work, inspection) => ask(work, 'discard', { confirm: work.id },
  'Compose did not answer, so it is not known whether the copy was deleted. Look at its state before you try again.', inspection);

/** Ends the wait for a test slot. The work is kept and nothing is merged. */
export const stopSlotWait = (work) => ask(work, 'stop-waiting', { waitingSince: work.testSlot.waitingSince },
  'Compose did not answer, so it is not known whether the wait has ended. Look at the state of the build before you try again.');

export function integratedWords({ repeated, completion, work }, before) {
  const merged = before.code + (repeated ? ' was already merged' : ' is merged') + ' into ' + before.branch
    + (work?.delivery?.commit ? ' as ' + shortCommit(work.delivery.commit) : '') + '.';
  const open = openItemWords({ delivery: true, completion });
  return [merged, mergeTestWords(work?.delivery?.testDecision), open].filter(Boolean).join(' ');
}

export const EMPTY_WORK = NONE;
