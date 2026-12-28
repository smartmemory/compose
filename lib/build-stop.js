/**
 * build-stop.js: what a stop may do to the program that runs a build, and what may be said about it.
 *
 * A build record is a note, the program is the fact. "Aborted" is said only when the program is gone, and a program is only
 * signalled when its number AND the moment it began match the record: the number alone can belong to another program by now.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { identifyProcess } from '../server/port-owner.js';
import { lookupBuildCancel } from './build-cancel.js';
import { scopedProtection } from './build-identity.js';

const POLL_MS = 50;
const IDENTIFY_EVERY_MS = 500;
const REQUEST_FILE = 'build-stop.json'; // one note for the whole project, as earlier packages wrote it. Still read, never written.
export const RECORDS_FOLDER = 'build-records';
const STOPPED = new Set(['aborted', 'killed']);
const ENDED = new Set(['complete', 'completed', 'done', 'failed', 'cancelled', ...STOPPED]);
const ATTEMPT_KEYS = ['featureCode', 'flowId', 'pid', 'startedAt'];

// 1. Who is the program

let ownStartId;

/** Put this program's number and start moment on a record. A moment the system will not tell is left out, never guessed. */
export function stampDriver(record, identify = identifyProcess) {
  record.pid = process.pid;
  Object.assign(record, scopedProtection(record));
  ownStartId ??= identify(process.pid)?.startId;
  delete record.pidSeenAt;
  if (ownStartId) { record.pidStartId = ownStartId; return; }
  delete record.pidStartId;
  record.pidSeenAt = new Date().toISOString(); // alive at this moment: a program that began later is another one
}

function numberInUse(pid) {
  if (pid === process.pid) return true; // this very program: nothing to ask
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

/** Began after the record named its number: another program. Only where the system tells the moment as a date (not on Linux). */
function beganLater(record, identify) {
  const seenAt = Date.parse(record.pidSeenAt ?? '');
  if (!Number.isFinite(seenAt)) return false;
  const { startId } = identify(record.pid) ?? {};
  return /^\w{3} \w{3} \d+ [\d:]+ \d{4}$/.test(startId ?? '') && Date.parse(startId) > seenAt + 2000;
}

/**
 * The program named by a record (`pid`, `pidStartId`):
 * 'own' it lives, 'gone' it ended (its number may be in use by another), 'unproven' the record carries no start moment,
 * 'unknown' the system did not answer.
 */
export function driverState(record, identify = identifyProcess) {
  if (!record?.pid || !numberInUse(record.pid)) return 'gone';
  if (!record.pidStartId) return beganLater(record, identify) ? 'gone' : 'unproven';
  const now = identify(record.pid);
  if (!now) return 'gone';
  if (now.unknown) return 'unknown';
  return now.startId === record.pidStartId ? 'own' : 'gone';
}

/** Ask the program to end. Proven again right before the signal. */
export function askDriverToEnd(record, identify = identifyProcess) {
  if (driverState(record, identify) !== 'own') return false;
  try { process.kill(record.pid, 'SIGTERM'); return true; } catch (error) {
    if (error.code !== 'ESRCH') console.log(`Driver SIGTERM failed: ${error.code ?? error.message}.`);
    return false;
  }
}

/** A cheap "is it gone" for a waiting loop: the number each time, the start moment twice a second. */
export function driverGoneProbe(record, identify = identifyProcess) {
  let next = 0;
  return () => {
    if (!numberInUse(record.pid)) return true;
    if (Date.now() < next) return false;
    next = Date.now() + IDENTIFY_EVERY_MS;
    return driverState(record, identify) === 'gone';
  };
}

/** Wait for the program itself, not for its record. `claim` reads the record and refuses when another build owns it. */
export async function waitForDriverEnd({ claim, gone, waitMs }) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const exited = gone();
    const claimed = claim(); // after the look at the program: its last word is on disk by then
    if (!claimed.ok || exited) return { ...claimed, exited };
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { ...claimed, exited: false };
    await new Promise((done) => setTimeout(done, Math.min(POLL_MS, remaining)));
  }
}

const NOT_ENDED = ['unreachable', 'unresolved', 'unsettled', 'unreaped'];

/** The engine closed the run AND saw the end of every agent in it. A closed run alone says nothing about its agents. */
export function agentsEnded(outcome) {
  return outcome?.flowSettled === true && !outcome.code && !NOT_ENDED.some((key) => outcome.agents?.[key] > 0);
}

/** The same, or there was nothing left to end: the engine does not know the run, or it had come to its own end. */
export function runEnded(outcome) {
  return agentsEnded(outcome) || outcome?.code === 'FLOW_NOT_FOUND'
    || (!outcome?.code && ['completed', 'failed', 'budget_exhausted'].includes(outcome?.status));
}

// 2. The note that a stop was asked for. A file of its own for each run: the running program keeps rewriting its record.

/** The name of the files of one run: its id, or before there is one its program and the moment it was started. */
export function runFileName({ flowId, pid, startedAt }) {
  return encodeURIComponent(flowId || `start-${pid}-${startedAt}`);
}

const notePath = (dataDir, record) => join(dataDir, RECORDS_FOLDER, `${runFileName(record)}.stop`);

/** `agentsLeft` = the run is closed, but the end of its agents was not seen. */
export function noteStopRequest(dataDir, record, { agentsLeft = false } = {}) {
  mkdirSync(join(dataDir, RECORDS_FOLDER), { recursive: true });
  const target = notePath(dataDir, record);
  const tmp = `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  const note = Object.fromEntries(ATTEMPT_KEYS.map((key) => [key, record[key] ?? null]));
  writeFileSync(tmp, JSON.stringify({ ...note, requestedAt: new Date().toISOString(), ...(agentsLeft && { agentsLeft }) }, null, 2));
  renameSync(tmp, target);
}

/** The note of this run goes. A stop of another build stays asked for. */
export function clearStopRequest(dataDir, record) {
  rmSync(notePath(dataDir, record), { force: true });
  if (readNote(join(dataDir, REQUEST_FILE), record)) rmSync(join(dataDir, REQUEST_FILE), { force: true });
}

/** The note for this very run, or null. */
export function stopRequestFor(dataDir, record) {
  return readNote(notePath(dataDir, record), record) ?? readNote(join(dataDir, REQUEST_FILE), record);
}

function readNote(path, record) {
  try {
    const note = JSON.parse(readFileSync(path, 'utf8'));
    return ATTEMPT_KEYS.every((key) => (note[key] ?? null) === (record[key] ?? null)) ? note : null;
  } catch { return null; } // no note, or one that cannot be read: no stop was asked for as far as anybody can tell
}

// 3. What a screen shows

/**
 * The record as a person should see it: "stopping" while the program of a stopped build still runs or cannot be told apart from
 * another one, and while the end of its agents was not seen (`agentsLeft`), "interrupted" when the
 * program of a running build is gone (Compose or its terminal was closed). The record itself stays: a new start resumes from it.
 */
export function buildStateView(record, dataDir, identify = identifyProcess) {
  if (!record) return record;
  const stopped = STOPPED.has(record.status);
  if (!stopped && ENDED.has(record.status)) return record;
  if (record.preparing && record.pendingStopAt && driverState(record, identify) !== 'gone') {
    return { ...record, status: 'stopping', stopRequestedAt: record.pendingStopAt };
  }
  const { requestedAt, agentsLeft } = stopRequestFor(dataDir, record) ?? {};
  if (agentsLeft) return { ...record, status: 'stopping', stopRequestedAt: requestedAt, agentsLeft };
  if (!stopped && !requestedAt) {
    const cutOff = record.status === 'running' && record.pid && driverState(record, identify) === 'gone';
    return cutOff ? { ...record, status: 'interrupted' } : record;
  }
  const here = Boolean(record.flowId && lookupBuildCancel(record.flowId));
  const state = record.pid === process.pid ? 'gone' : driverState(record, identify);
  if (here || state !== 'gone') { // its end is not proven, whatever the record says
    return { ...record, status: 'stopping', ...(requestedAt ? { stopRequestedAt: requestedAt } : {}) };
  }
  return stopped ? record : { ...record, status: 'aborted', completedAt: record.completedAt ?? requestedAt };
}

const SENTENCES = {
  driver_still_running: 'The build was asked to stop, but its program is still running. Wait a moment and press Stop again. '
    + 'If it stays, go to the computer and close the terminal window it was started in, or quit Compose if it was started there.',
  driver_unconfirmed: 'Compose could not check whether the program of this build has ended, so nothing is reported as stopped. Try again in a moment.',
  driver_finishing: 'The work of this build had already ended. Its program is still closing. Look again in a moment.',
  attempt_mismatch: 'This page showed an older run. Another run is active now. Look at it again before you stop it.',
  feature_mismatch: 'Another feature is being built now. Look at it again before you stop it.',
  no_active_build: 'No build is running.',
  several_builds: 'More than one build is running. Say which one: compose build <feature code> --abort. Nothing was stopped.',
  already_complete: 'The build had already finished.',
  already_completed: 'The build had already finished.',
  already_failed: 'The build had already failed.',
  already_aborted: 'The build was already stopped.',
  already_killed: 'The build was already stopped.',
  ownership_lost: 'Another run took over in the meantime. Nothing was changed on it.',
  ownership_unverifiable: 'The record of this build is not complete enough to stop it safely.',
  driver_unproven: 'The build was asked to stop, but Compose cannot tell whether its program has ended. Close the terminal window '
    + 'it was started in, or quit Compose if it was started there. If neither is open any more, restart the computer. '
    + 'The build counts as stopped as soon as that program is gone.',
  agents_left: 'The build was stopped, but the end of its agents was not seen. One may still be working, so nothing new starts in '
    + 'this project yet. Press Stop again in a moment. If this stays, close the terminal window or program the build ran in, '
    + 'or restart the computer, and press Stop again.',
};

/** One sentence for a person, or null when there is nothing to add. */
export function stopSentence(result) {
  if (!result || result.ok) return null;
  return SENTENCES[result.reason]
    ?? 'The stop could not be confirmed. The build may still be running. Look again in a moment and press Stop again.';
}
