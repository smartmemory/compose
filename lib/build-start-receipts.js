/**
 * build-start-receipts.js: every start of a build has a receipt, so a lost answer never has to be guessed at.
 *
 * The receipts lie in the ledger that the starts of units already have (roadmap-launch-receipts.js): same folder, lock and rule
 * for request ids, and one lookup for both (`requestStatus`). They carry a name of their own, because a build holds no unit and
 * no lane. A receipt is written before anything runs and gets its end in a second file. Without an end, the program that made
 * the start decides what may be said, and when that program is gone, the run it began: somebody may have gone on with it (Resume).
 * Shape of an answer: contracts/build-start-receipt.schema.json
 */
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { readBuildHistory } from './build-history.js';
import { recordOfRun } from './build-record.js';
import { buildStateView, driverState, stampDriver } from './build-stop.js';
import { hash } from './roadmap-journal.js';
import { REQUEST_ID, machineId, startLedger, startStatus, withStartLedger } from './roadmap-launch-receipts.js';
import { replaceFile } from './replace-file.js';

const NAME = /^[a-f0-9]{64}\.build$/;
const ENDS = new Set(['ended', 'refused']);
/** Starts this program is working on. A receipt of this program that is not in here ended without its end being written. */
const working = new Set();

/** What was asked, and nothing else: the same id with another digest is another start. */
const digestOf = (asked) => hash(['build-start', asked.mode ?? 'feature', asked.featureCode ?? null,
  asked.mode === 'new' && typeof asked.description === 'string' ? asked.description.trim() : asked.description ?? '',
  asked.features ?? null, asked.resume === true, asked.expectedFlowId ?? null, asked.retryOf ?? null,
  asked.again ?? null, ...(asked.revisions === undefined ? [] : [asked.revisions]),
  ...(asked.sourceRevision === undefined ? [] : ['single', asked.sourceRevision])]);

const short = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

// 1. Read

function readReceipt(dir, name) {
  const file = join(dir, name);
  if (!lstatSync(file, { throwIfNoEntry: false })) return null;
  if (!lstatSync(file).isFile()) throw new Error('Invalid build receipt');
  const start = JSON.parse(readFileSync(file, 'utf8'));
  if (!start?.request || hash(start.request) + '.build' !== name || !Number.isFinite(Date.parse(start.at))) throw new Error('Receipt identity changed');
  if (!existsSync(file + '.result')) return start;
  const end = JSON.parse(readFileSync(file + '.result', 'utf8'));
  if (!ENDS.has(end?.state) || !Number.isFinite(Date.parse(end.answeredAt))) throw new Error('Invalid end of a build receipt');
  return { ...start, end };
}

/** What can be proven about a start whose end is not written. */
function openState(start) {
  if (start.machine !== machineId()) return 'unproven';
  const driver = driverState(start);
  if (driver === 'gone') return 'interrupted';
  if (start.pid === process.pid) return working.has(start.request) ? 'running' : 'interrupted';
  return driver === 'own' ? 'running' : 'unproven';
}

/**
 * What became of the run of a start whose program closed under it: `running` again, or the end it came to since. null when nobody
 * went on with it. The past builds hold that end, the program that went on wrote it there.
 */
function sinceThen(root, start) {
  const file = join(startLedger(root), hash(start.request) + '.build.run');
  if (!existsSync(file)) return null;
  const { flowId } = JSON.parse(readFileSync(file, 'utf8'));
  const dataDir = join(root, '.compose', 'data');
  const record = buildStateView(recordOfRun(dataDir, flowId), dataDir);
  if (['running', 'stopping'].includes(record?.status)) return { state: 'running', flowId };
  const row = readBuildHistory(dataDir, { limit: Infinity }).find((one) => one?.flowId === flowId && Date.parse(one.completedAt) >= Date.parse(start.at));
  if (!row) return null;
  const outcome = row.status === 'complete' && row.completionHeld === true ? 'review' : row.status;
  return { state: 'ended', outcome, flowId, answeredAt: row.completedAt, ...(short(row.failureReason, 500) && { reason: short(row.failureReason, 500) }) };
}

/** The receipt as a caller may see it: no program number, no folder, no text of the task. */
function view(root, start) {
  const { request, code, mode, at, retryOf } = start;
  const state = start.end?.state ?? openState(start);
  let end = start.end;
  if (state === 'interrupted') {
    try { end = sinceThen(root, start); } catch (error) {
      console.warn(`[build] WARNING: whether somebody went on with a start could not be read, so it counts as interrupted: ${error.message}`);
    }
  }
  return { kind: 'build', request, code, mode, state, at,
    ...(retryOf && { retryOf }), ...(start.features && { features: start.features }), ...end };
}

function answer(root, start) {
  const receipt = view(root, start);
  return { workspace: start.workspace, request: start.request, state: receipt.state, receipt };
}

/** What is known of one request, whichever kind of start it was. `unknown` = no record of it, which is neither failed nor done. */
export function requestStatus(root, workspace, request) {
  if (typeof request !== 'string' || !REQUEST_ID.test(request)) throw new Error('Invalid launch request ID');
  const dir = startLedger(root);
  const start = dir && readReceipt(dir, hash(request) + '.build');
  if (!start) return startStatus(root, workspace, request);
  return start.workspace === workspace ? answer(root, start) : { workspace, request, state: 'unknown', receipt: null };
}

/** The receipt of the start that stands in the way of a refused one, or null when it left none (a start from the command line). */
export function firstAttempt(root, request) {
  if (!request) return null;
  const dir = startLedger(realpathSync(root));
  const start = dir && readReceipt(dir, hash(request) + '.build');
  return start ? view(root, start) : null;
}

/** The start that is running right now with the same contents. One unreadable receipt does not hide the others. */
function sameStillRunning(root, dir, digest, request) {
  for (const name of readdirSync(dir)) {
    if (!NAME.test(name) || existsSync(join(dir, name + '.result'))) continue;
    try {
      const start = readReceipt(dir, name);
      if (start.digest === digest && start.request !== request && openState(start) === 'running') return view(root, start);
    } catch (error) {
      console.warn(`[build] WARNING: a start receipt could not be read, so it is not counted: ${error.message}`);
    }
  }
  return null;
}

// 2. Write

const write = (file, value) => replaceFile(file, JSON.stringify(value), { mode: 0o600, create: true, flush: true });

/** Build receipts stay on this computer. They must not make the project look changed: GSD starts only on a clean one. */
function keepOutOfGit(dir) {
  const file = join(dir, '.gitignore');
  const names = '.gitignore\n*.build\n*.build.result\n*.build.run\nclaim.lock*\n';
  if (!existsSync(file) || readFileSync(file, 'utf8') === names.replace('*.build.run\n', '')) replaceFile(file, names, { flush: true });
}

/** Sent before with other contents. Nothing is written and nothing starts. */
export class StartConflict extends Error {
  constructor(first) {
    super('This start was already sent once, for something else. Nothing new was started.');
    this.name = 'StartConflict';
    this.first = first;
  }
}

/**
 * Record a start before it is made.
 * @returns {{ known: object|null, first: object|null, end: (outcome: object) => void }} `known`: this very start was recorded
 * before, so nothing may start now. `first`: a new project from the same words is being made right now. It has no feature code
 * yet, so no start claim can see it. `end` writes how the start ended, once.
 */
export function recordBuildStart(root, workspace, request, asked) {
  if (typeof request !== 'string' || !REQUEST_ID.test(request)) throw new Error('Invalid launch request ID');
  const home = realpathSync(root);
  const digest = digestOf(asked);
  const name = hash(request) + '.build';
  const seen = withStartLedger(home, (dir) => {
    if (existsSync(join(dir, hash(request) + '.claim'))) throw new StartConflict(null);
    const same = readReceipt(dir, name);
    if (same) {
      if (same.digest !== digest || same.workspace !== workspace) throw new StartConflict(same.workspace === workspace ? view(home, same) : null);
      return { known: answer(home, same), first: null };
    }
    keepOutOfGit(dir);
    const start = { workspace, request, digest, mode: short(asked.mode, 20) ?? 'feature', code: short(asked.featureCode, 200),
      ...(Array.isArray(asked.features) && { features: asked.features.length }),
      ...(asked.retryOf && { retryOf: { completedAt: short(asked.retryOf.completedAt, 40), flowId: short(asked.retryOf.flowId, 200) } }),
      machine: machineId(), at: new Date().toISOString() };
    stampDriver(start);
    write(join(dir, name), start);
    working.add(request);
    return { known: null, first: start.mode === 'new' ? sameStillRunning(home, dir, digest, request) : null };
  });
  return { ...seen, end: (outcome) => endStart(home, name, request, outcome) };
}

function endStart(home, name, request, outcome) {
  try {
    withStartLedger(home, (dir) => write(join(dir, name + '.result'), { ...outcome, answeredAt: new Date().toISOString() }));
  } catch (error) {
    console.warn(`[build] WARNING: how a start ended could not be written (${error.code ?? error.message}). Its receipt will say that the end is not known.`);
  } finally { working.delete(request); }
}

/** Which run a start began, written the moment the engine gave it one. Only a start with a receipt has a line. It never stops a build. */
export function noteRunOfStart(root, request, flowId) {
  if (!request || !flowId) return;
  try {
    withStartLedger(realpathSync(root), (dir) => {
      const file = join(dir, hash(request) + '.build');
      if (existsSync(file) && !existsSync(file + '.run')) write(file + '.run', { flowId });
    });
  } catch (error) {
    console.warn(`[build] WARNING: the run of a start could not be noted (${error.code ?? error.message}). If Compose is closed under it, its receipt will not say how the run ended later.`);
  }
}
