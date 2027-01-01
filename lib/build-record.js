/**
 * build-record.js: the record of a build, wherever it is kept. The only module that finds, writes or removes one.
 *
 * active-build.json holds the build that started last. When a build of another feature starts, the record that was there moves
 * whole to a file of its own (build-records/<run>.json) and its program goes on writing there. So builds side by side never
 * write into each other's record, and whoever asks for one build gets that one.
 *
 * Whose a record is, is decided in one place (`claimIn`): the run id, and before there is one the program and its start.
 */
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { lookupBuildCancel } from './build-cancel.js';
import { RECORDS_FOLDER, buildStateView, clearStopRequest, driverState, runFileName, stampDriver, stopRequestFor } from './build-stop.js';
import { acquireDirLockSync } from './dir-lock.js';
import { hideInFailures } from './mask-secrets.js';
import { keepRun } from './unfinished-runs.js';

export const LATEST_RECORD = 'active-build.json';
export { RECORDS_FOLDER };

const OVER = new Set(['complete', 'completed', 'aborted', 'killed']); // nothing goes on with such a build
const ENDED = new Set([...OVER, 'failed', 'cancelled', 'done']);

// 1. The files

const latestPath = (dataDir) => join(dataDir, LATEST_RECORD);
const ownPath = (dataDir, record) => join(dataDir, RECORDS_FOLDER, `${runFileName(record)}.json`);
// A refusal restores the previous record. Keep just the last stopped startup
// per feature, so the waiting page can confirm its exact request after rollback.
const receiptPath = (dataDir, code) => join(dataDir, RECORDS_FOLDER, `${encodeURIComponent(code)}.stopped-start`);

export function stoppedPreparation(dataDir, featureCode, attempt) {
  if (!featureCode || !attempt?.startupId) return null;
  const receipt = readRecord(receiptPath(dataDir, featureCode));
  return receipt?.featureCode === featureCode && receipt.startupId === attempt.startupId
    && receipt.pid === attempt.pid && receipt.startedAt === attempt.startedAt
    && (receipt.flowId ?? null) === (attempt.flowId ?? null) ? receipt : null;
}

function readRecord(path) {
  try {
    const record = JSON.parse(readFileSync(path, 'utf-8'));
    return record && typeof record === 'object' ? record : null;
  } catch { return null; }
}

function ownFiles(dataDir) {
  try {
    return readdirSync(join(dataDir, RECORDS_FOLDER)).filter((name) => name.endsWith('.json')).map((name) => join(dataDir, RECORDS_FOLDER, name));
  } catch { return []; }
}

function save(path, record) {
  const tmp = `${path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmp, JSON.stringify(record, hideInFailures, 2));
  renameSync(tmp, path);
}

/** Read, change and write as one step, for every program of the project. Not reentrant. */
function locked(dataDir, work) {
  const folder = join(dataDir, RECORDS_FOLDER);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, '.gitignore'), '*\n'); // never part of a change, like the start claims
  const release = acquireDirLockSync(join(folder, 'writing.lock'));
  try { return work(); } finally { release(); }
}

// 2. Whose record it is

/** The two name the same run. Strict on purpose: what is missing never matches. */
function sameRun(a, b) {
  if (!a || !b || a.featureCode !== b.featureCode) return false;
  if (a.flowId && b.flowId) return a.flowId === b.flowId;
  return Boolean(a.pid && b.pid && a.startedAt && b.startedAt) && a.pid === b.pid && a.startedAt === b.startedAt;
}

/** Every record with its file, the latest first. The latest is looked at twice: a record may move while the folder is read. */
function located(dataDir) {
  const found = [];
  const add = (path) => {
    const record = readRecord(path);
    if (record && !found.some((other) => other.path === path || sameRun(other.record, record))) found.push({ path, record });
  };
  add(latestPath(dataDir));
  ownFiles(dataDir).forEach(add);
  const now = readRecord(latestPath(dataDir));
  if (now && !found.some(({ record }) => sameRun(record, now))) found.unshift({ path: latestPath(dataDir), record: now });
  return found;
}

/**
 * The record of the build `who` ({ featureCode, flowId, pid, startedAt }), or why there is none: 'ownership_lost', or
 * 'ownership_unverifiable' when a record of the feature carries too little to tell.
 */
function claimIn(records, who) {
  const mine = records.find(({ record }) => sameRun(record, who));
  if (mine) return { ok: true, ...mine };
  const unclear = records.some(({ record }) => record.featureCode === who.featureCode && !(record.flowId && who.flowId)
    && !(record.pid && who.pid && record.startedAt && who.startedAt));
  return { ok: false, reason: unclear ? 'ownership_unverifiable' : 'ownership_lost' };
}

/** For callers that know only part of it: every given key that the record has must match. An exact match comes first. */
function looseIn(records, who) {
  const exact = claimIn(records, who);
  if (exact.ok) return exact;
  const mine = records.find(({ record }) => ['flowId', 'featureCode'].every((key) => !who[key] || !record[key] || record[key] === who[key]));
  return mine ? { ok: true, ...mine } : exact;
}

// 3. Read

/** The build that started last, or null. */
export const readActiveBuild = (dataDir) => readRecord(latestPath(dataDir));

/** The record of every build of the project that has one, the latest first. */
export const buildRecords = (dataDir) => located(dataDir).map(({ record }) => record);

/** `{ ok: true, record }` for this very build, wherever its record is, or `{ ok: false, reason }`. */
export function claimBuildRecord(dataDir, who) {
  const { ok, record, reason } = claimIn(located(dataDir), who);
  return ok ? { ok, record } : { ok, reason };
}

/** Every file with a record, for a reader that must know when one cannot be read. */
export const recordFiles = (dataDir) => [latestPath(dataDir), ...ownFiles(dataDir)];

/** The record of a run, by its id alone. */
export const recordOfRun = (dataDir, flowId) => (flowId ? buildRecords(dataDir).find((record) => record.flowId === flowId) ?? null : null);

/**
 * The newest record of a feature, or null. A start that broke off before the engine gave it a run says less than the run
 * before it, so that one is taken when there is one.
 */
export function recordOfFeature(dataDir, featureCode) {
  const own = buildRecords(dataDir).filter((record) => record.featureCode === featureCode);
  const [first] = own;
  if (first && !first.flowId && driverState(first) === 'gone') return own.find((record) => record.flowId) ?? first;
  return first ?? null;
}

/**
 * Check the displayed run and write a related record without letting a new
 * build take its place. The action must be synchronous and must not reenter
 * the build writer. Acquire the budget ledger lock only inside this one.
 */
export function withFeatureRecord(dataDir, featureCode, action) {
  return locked(dataDir, () => action(recordOfFeature(dataDir, featureCode)));
}

/** The records beside the one of the latest build. */
export const otherRecords = (dataDir) => located(dataDir).filter(({ path }) => path !== latestPath(dataDir)).map(({ record }) => record);

/** A view (`buildStateView`) of a build at work, stopping, or paused. */
export const notEnded = ({ status }) => status !== 'interrupted' && !ENDED.has(status);

/** A view that the pages show beside the latest build: it has not ended, or its program is gone and its run can go on. */
export const shownBeside = (view) => notEnded(view) || Boolean(view.status === 'interrupted' && view.flowId);

/** Every build that has not ended, as a person should see it. The latest first. */
export const openBuilds = (dataDir) => buildRecords(dataDir).map((record) => buildStateView(record, dataDir)).filter(notEnded);

// 4. Write

/**
 * Change the record of the build `who` where it is. `change` gets the record as it is now and returns the new one, or null to
 * leave it. Returns what was written, or null: without a record nothing is written, and never into the one of another build.
 * `stampPid`: the writer is the program of the build. `loose`: `who` is known only in part (see `looseIn`).
 */
export function changeBuildRecord(dataDir, who, change, { stampPid = true, loose = false } = {}) {
  if (!who || !located(dataDir).length) return null;
  return locked(dataDir, () => {
    const found = (loose ? looseIn : claimIn)(located(dataDir), who);
    const next = found.ok ? change(found.record) : null;
    if (!next) return null;
    if (ENDED.has(next.status)) {
      delete next.preparing;
      delete next.pendingStopAt;
    }
    if (stampPid) stampDriver(next);
    const path = found.path === latestPath(dataDir) ? found.path : ownPath(dataDir, next);
    save(path, next);
    if (path !== found.path) rmSync(found.path, { force: true }); // the engine gave it its run id, or it says who it is now
    return next;
  });
}

/** Nothing will ask for this record again: it is over, its program too, and no stop of it is open. */
const doneWith = (dataDir, record) => OVER.has(record.status) && !stopRequestFor(dataDir, record)
  && (record.pid === process.pid ? !lookupBuildCancel(record.flowId) : driverState(record) === 'gone');

/**
 * Put the build that starts or goes on in the place of the latest. The record of another feature moves whole to its own file.
 * An earlier record of the same feature is replaced. Returns what takes this back when the engine does not take the run.
 */
export function takeLatestPlace(dataDir, state, { stampPid = true } = {}) {
  mkdirSync(dataDir, { recursive: true });
  if (stampPid) stampDriver(state);
  return locked(dataDir, () => {
    const latest = latestPath(dataDir);
    const displaced = readRecord(latest);
    const replaced = located(dataDir).filter(({ record }) => record.featureCode === state.featureCode);
    const moved = displaced && displaced.featureCode !== state.featureCode ? displaced : null;
    const kept = moved && !doneWith(dataDir, moved);
    if (moved) keepOpenRun(dataDir, moved);
    if (kept) save(ownPath(dataDir, moved), moved); // first the copy, then the place: a reader never misses it
    save(latest, state);
    // Every file is looked at, also a copy that a program left behind when it died between two writes.
    for (const path of ownFiles(dataDir)) {
      const record = readRecord(path);
      if (record && (record.featureCode === state.featureCode || doneWith(dataDir, record) || (!kept && sameRun(record, moved)))) rmSync(path, { force: true });
    }
    return () => giveBack(dataDir, state, { replaced, moved, kept });
  });
}

/** The start came to nothing. What it replaced comes back where it was; a build that moved away returns as it is by now. */
function giveBack(dataDir, state, { replaced, moved, kept }) {
  return locked(dataDir, () => {
    const latest = latestPath(dataDir);
    const mine = located(dataDir).find(({ record }) => record.featureCode === state.featureCode && record.pid === process.pid
      && record.startedAt === state.startedAt && record.resumedAt === state.resumedAt);
    if (mine?.record.status !== 'running' || (state.startupId && mine.record.startupId !== state.startupId)) return;
    if (mine.record.pendingStopAt && mine.record.startupId) {
      const { featureCode, flowId, pid, startedAt, startupId } = mine.record;
      save(receiptPath(dataDir, featureCode), { featureCode, flowId, pid, startedAt, startupId, status: 'aborted' });
    }
    rmSync(mine.path, { force: true });
    for (const { path, record } of replaced) save(path === latest && mine.path !== latest ? ownPath(dataDir, record) : path, record);
    if (mine.path !== latest || !moved) return mine.record;
    const now = kept ? readRecord(ownPath(dataDir, moved)) ?? located(dataDir).find(({ record }) => sameRun(record, moved))?.record : moved;
    if (!now) return mine.record;
    save(latest, now);
    rmSync(ownPath(dataDir, now), { force: true });
    return mine.record;
  });
}

/** The run of a record that is about to move or to go may still be open, so it is remembered (unfinished-runs.js). */
export function keepOpenRun(dataDir, record) {
  if (record?.flowId && record.status !== 'complete') keepRun(dataDir, record, { stopped: false });
}

/** Write a whole record: where the build has one, else in the place of the latest. */
export function writeActiveBuild(dataDir, state, { stampPid = true } = {}) {
  const replace = (record) => record.preparing && state.status === 'running'
    ? { ...state, preparing: true, startupId: record.startupId, startedAt: record.startedAt, pendingStopAt: record.pendingStopAt } : state;
  if (!changeBuildRecord(dataDir, state, replace, { stampPid })) takeLatestPlace(dataDir, state, { stampPid });
}

/** Remove the record of the latest build, or every record of `featureCode`. */
export function deleteActiveBuild(dataDir, { featureCode } = {}) {
  if (!located(dataDir).length) return;
  locked(dataDir, () => {
    const latest = readActiveBuild(dataDir);
    for (const path of [latestPath(dataDir), ...ownFiles(dataDir)]) {
      const record = readRecord(path);
      const goes = featureCode ? record?.featureCode === featureCode : path === latestPath(dataDir) || sameRun(record, latest);
      if (!goes) continue;
      keepOpenRun(dataDir, record);
      if (record) clearStopRequest(dataDir, record);
      rmSync(path, { force: true });
    }
  });
}
