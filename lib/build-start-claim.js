/**
 * build-start-claim.js: one start per feature, whoever asks.
 *
 * A start takes its claim before it does anything else and keeps it until the run ends, however it ends. The claim is a file
 * in the project, so two servers and a command line see the same one. Every kind of run (feature, bug fix, plan, GSD) takes the
 * same claim for the same code. A claim whose program is gone is taken over: a killed build never locks its feature.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { acquireDirLockSync } from './dir-lock.js';
import { driverGoneProbe, driverState, RECORDS_FOLDER, stampDriver } from './build-stop.js';

const FOLDER = 'build-claims';
/** Asked for by "Build all": one sweep per project. Not a valid feature code, so it cannot meet one. */
export const SWEEP = '@all';
/** All kickoffs in this project write the same discovery directory and the same initial roadmap. */
export const KICKOFF = '@kickoff';
const BEAT_MS = 5000;
/** Only for a claim whose program cannot be proven by its start moment. */
const SILENT_MS = 120000;

const KINDS = { feature: 'A build', bug: 'A bug fix', plan: 'A plan run', gsd: 'A GSD run', new: 'The start of a new product', all: '"Build all"',
  recovery: 'The recovery of a saved build', merge: 'The merge of a saved build', discard: 'The removal of a saved build' };

// 1. The refusal

/** The words "already running" are read by the start route, which answers 409. */
export class BuildStartRefused extends Error {
  constructor(code, holder) {
    super(code === KICKOFF
      ? 'A product kickoff is already running in this folder. Wait for it to finish, stop it, or use a separate project folder.'
      : code === SWEEP
      ? '"Build all" is already running for this project. Wait until it ends, or stop the build it is working on.'
      : `${KINDS[holder?.kind] ?? 'A build'} is already running for ${code}. Nothing new was started. `
        + 'If you just stopped it, wait a moment and try again.');
    this.name = 'BuildStartRefused';
    this.code = 'BUILD_ALREADY_CLAIMED';
    this.holder = holder ? { kind: holder.kind, startedAt: holder.startedAt, request: holder.request ?? null } : null;
  }
}

// 2. Read and judge

function readClaim(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try { return JSON.parse(text); } catch {
    console.warn('[build] WARNING: a start claim could not be read. It is treated as left over by a program that ended.');
    return null;
  }
}

function stillHeld(claim, file) {
  if (!claim) return false;
  const state = driverState(claim);
  if (state === 'own') return true;
  if (state === 'gone') return false;
  return Date.now() - statSync(file).mtimeMs < SILENT_MS;
}

/** Is a run of this code at work right now, in this program or another one? */
export function startIsClaimed(cwd, code) {
  const file = join(cwd, '.compose', 'data', FOLDER, `${encodeURIComponent(code)}.json`);
  return stillHeld(readClaim(file), file);
}

/** The active batch alone can protect the places it reviewed, including across a second server. */
export function activeSweep(cwd) {
  const file = join(cwd, '.compose', 'data', FOLDER, `${encodeURIComponent(SWEEP)}.json`);
  const claim = readClaim(file);
  if (!claim?.selection || !stillHeld(claim, file)) return null;
  return { selection: claim.selection, remember: rows => rememberRows(file, claim, rows) };
}

// A later build can remove a table row first printed by an earlier one.
// Remember only its appearance. Never carry edits into a replacement run.
function rememberRows(file, claim, rows) {
  const generated = new Set(rows.map(row => row.code));
  const appeared = ([code, place]) => !place.table && generated.has(code);
  if (!claim.selection.some(appeared)) return;
  const unlock = acquireDirLockSync(join(dirname(file), 'taking.lock'));
  try {
    const current = readClaim(file);
    if (current?.token !== claim.token) return;
    for (const [code, place] of current.selection) {
      if (generated.has(code)) place.table = true;
    }
    saveClaim(file, current);
  } finally { unlock(); }
}

function saveClaim(file, claim) {
  const tmp = `${file}.${claim.token}.tmp`;
  writeFileSync(tmp, JSON.stringify(claim));
  renameSync(tmp, file);
}

// Persist just the last answer per feature. A missing claim alone could mean
// the program died, the start failed, or a different start has taken its place.
const stopAnswer = (dataDir, code) => join(dataDir, RECORDS_FOLDER, `${encodeURIComponent(code)}.claim-stop`);

// The first record and a named CLI Stop compete under this same lock. After
// publication a Stop must use the build record, never a feature name alone.
export function stopBeforeRecord(dataDir, code) {
  const folder = join(dataDir, FOLDER);
  const file = join(folder, `${encodeURIComponent(code)}.json`);
  const seen = readClaim(file);
  if (!seen?.awaitingRecord) return null;
  const unlock = acquireDirLockSync(join(folder, 'taking.lock'));
  try {
    const current = readClaim(file);
    if (current?.token !== seen.token || !current.awaitingRecord || !stillHeld(current, file)) return null;
    saveClaim(file, { ...current, stopRequested: true });
    const gone = driverGoneProbe(current);
    return {
      pid: current.pid,
      finished: () => readClaim(file)?.token !== current.token || gone(),
      outcome: () => {
        const answer = readClaim(stopAnswer(dataDir, code));
        return answer?.token === current.token ? answer.status : null;
      },
    };
  } finally { unlock(); }
}

export function stoppedStart() {
  return Object.assign(new Error('Stopped before the engine started this attempt.'), { buildStopped: true, stoppedBeforeStart: true });
}

// 3. Take and give back

/**
 * Take the claim or throw BuildStartRefused. Returns the function that gives it back.
 * `request` = the receipt of the start (build-start-receipts.js), so that a refused second one can name the first.
 * Judging and writing happen under one short lock, so two takers of a left-over claim cannot both win.
 */
export function claimBuildStart(cwd, code, kind, request, { awaitingRecord = false, selection } = {}) {
  const folder = join(cwd, '.compose', 'data', FOLDER);
  const file = join(folder, `${encodeURIComponent(code)}.json`);
  mkdirSync(folder, { recursive: true });
  // The folder ignores itself: a claim must never make the project look changed (GSD starts only on a clean one) or be shipped.
  writeFileSync(join(folder, '.gitignore'), '*\n');
  const claim = { featureCode: code, kind, ...(request && { request }), token: randomUUID(), startedAt: new Date().toISOString() };
  if (awaitingRecord) claim.awaitingRecord = true;
  if (code === SWEEP && selection?.length) claim.selection = selection;
  stampDriver(claim);

  const unlock = acquireDirLockSync(join(folder, 'taking.lock'));
  try {
    const holder = readClaim(file);
    if (stillHeld(holder, file)) throw new BuildStartRefused(code, holder);
    saveClaim(file, claim);
  } finally { unlock(); }

  const beat = setInterval(() => {
    try { utimesSync(file, new Date(), new Date()); } catch { /* given back or taken over: the token check below decides */ }
  }, BEAT_MS);
  beat.unref?.();

  const release = (outcome) => {
    clearInterval(beat);
    try {
      const unlock = acquireDirLockSync(join(folder, 'taking.lock'));
      try {
        const current = readClaim(file);
        if (current?.token === claim.token) {
          try {
            if (current.stopRequested) {
              const dataDir = join(cwd, '.compose', 'data');
              mkdirSync(join(dataDir, RECORDS_FOLDER), { recursive: true });
              saveClaim(stopAnswer(dataDir, code), { token: claim.token, status: outcome });
            }
          } finally { rmSync(file, { force: true }); }
        }
      } finally { unlock(); }
    } catch (error) {
      console.warn(`[build] WARNING: the start claim of ${code} could not be removed (${error.code ?? error.message}). `
        + 'It is ignored once this program ends.');
    }
  };
  release.publish = (write) => {
    const unlock = acquireDirLockSync(join(folder, 'taking.lock'));
    try {
      const current = readClaim(file);
      if (current?.token !== claim.token) throw new Error('The start changed before its record was ready.');
      if (current.stopRequested) throw stoppedStart();
      const rollback = write();
      try {
        if (current.awaitingRecord) saveClaim(file, { ...current, awaitingRecord: false });
      } catch (error) { rollback(); throw error; }
      return rollback;
    } finally { unlock(); }
  };
  // Auto-resume can discover that the previous run is over. Return the
  // named Stop target to the claim before restoring the earlier record.
  release.publish.replacing = (rollback) => {
    const unlock = acquireDirLockSync(join(folder, 'taking.lock'));
    try {
      const current = readClaim(file);
      if (current?.token !== claim.token) throw new Error('The start changed before the replacement was ready.');
      saveClaim(file, { ...current, awaitingRecord: true });
      return rollback();
    } finally { unlock(); }
  };
  return release;
}

/** Run `work` while holding the claim. Given back on every way out, a failed start included. */
export async function withBuildClaim(cwd, code, kind, work, request, selection) {
  const awaitingRecord = code !== KICKOFF && ['feature', 'bug', 'plan', 'new'].includes(kind);
  const release = claimBuildStart(cwd, code, kind, request, { awaitingRecord, selection });
  let outcome = 'failed';
  try {
    const result = await work(release.publish);
    outcome = result?.status;
    return result;
  } catch (error) {
    if (error?.buildStopped) outcome = 'aborted';
    throw error;
  } finally { release(outcome); }
}
