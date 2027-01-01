// Append a claim before asking the ops launcher. A lost answer never permits a second start by itself:
// a new try names the start it follows (retryOf), and only one proven not to run can be followed.
import { hostname } from 'node:os';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { hash } from './roadmap-journal.js';
import { linkStatus } from './reviewed-job.js';
import { liveReceipts } from './roadmap-dispatch.js';
import { acquireDirLockSync } from './dir-lock.js';
import { replaceFile } from './replace-file.js';
import { boundOutcome, launchOrigin, observationFor, publicLaunch, verifyBoundClaim, verifyObservation } from './launch-executor-proof.js';

/** One rule for every request id, whatever was started with it. */
export const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** The folder of the ledger, or null when nothing was ever started here. */
export const startLedger = (root) => directory(root);

function directory(root, create = false) {
  let dir = root;
  for (const part of ['.compose', 'data', 'roadmap-starts']) {
    dir = join(dir, part);
    if (!existsSync(dir)) {
      if (!create) return null;
      mkdirSync(dir, { mode: 0o700, recursive: true });
    }
    if (realpathSync(dir) !== dir || !lstatSync(dir).isDirectory()) throw Error('Invalid start ledger');
  }
  return dir;
}
function read(file) {
  if (!lstatSync(file).isFile()) throw Error('Invalid receipt');
  return JSON.parse(readFileSync(file, 'utf8'));
}
// An outcome may only answer the claim, never replace its identity.
function readClaim(file, name) {
  const claim = read(file);
  if (!claim?.request || claim.state !== 'pending' || hash(claim.request) + '.claim' !== name)
    throw Error('Receipt identity changed');
  const resultFile = file + '.result';
  verifyBoundClaim(claim);
  const hasResult = lstatSync(resultFile, { throwIfNoEntry: false });
  const result = hasResult ? read(resultFile) : null;
  if (hasResult) validateOutcome(claim, result);
  if (!claim.bound) return { ...claim, ...result };
  const evidence = file + '.executor';
  const hasEvidence = lstatSync(evidence, { throwIfNoEntry: false });
  const observation = hasEvidence ? read(evidence) : null;
  if (hasEvidence && !observation) throw Error('Invalid executor observation');
  verifyObservation(claim, observation, result);
  return { ...claim, ...result, observation, ...(result?.state === 'accepted' && { execution: observation.execution }) };
}

export function validateOutcome(claim, result) {
  const allowed = result?.state === 'accepted'
    ? ['state', 'answeredAt', 'job', 'account', 'session', 'verifiedBrief', 'mark']
    : ['state', 'answeredAt', 'reason', 'code'];
  if (!Number.isFinite(Date.parse(result?.answeredAt)) || Object.keys(result).some(k => !allowed.includes(k)))
    throw Error('Invalid launch outcome');
  if (result.state === 'accepted') {
    // Historical receipts remain readable without inferring checks they never performed.
    if (claim.briefSha256 !== undefined || result.verifiedBrief !== undefined) {
      if (!/^[a-f0-9]{64}$/.test(claim.briefSha256) || result.verifiedBrief !== claim.briefSha256)
        throw Error('Launch brief does not match approval');
    }
    if (result.mark !== undefined && (typeof result.mark !== 'string' || !result.mark.startsWith(result.job + ':')))
      throw Error('Launch mark does not match job');
    if (typeof result.job !== 'string' || !result.job || (claim.label && result.job !== claim.label) ||
        (claim.lane && (claim.label || result.session) && claim.lane !== result.session))
      throw Error('Invalid launch outcome');
  } else if (result.state !== 'refused' || typeof result.reason !== 'string' || !result.reason.trim() ||
             (result.code !== undefined && (!Number.isInteger(result.code) || result.code === 0))) {
    throw Error('Invalid launch outcome');
  }
}

/** This computer, without its name: a start made elsewhere cannot be judged by the programs that run here. */
export const machineId = () => hash(['compose-start', hostname()]);

/** The launcher did say something, only nothing Compose can match: a missing job record then proves nothing. */
export function noteUnclearAnswer(root, request) {
  withStartLedger(root, (dir) => replaceFile(join(dir, hash(request) + '.claim.unclear'), '', { mode: 0o600, flush: true }));
}
export const unclearAnswer = (root, request) => existsSync(join(directory(root), hash(request) + '.claim.unclear'));

/** A person looked for the job of this start and says that it does not run. Written under the lock, after Compose looked once more. */
export const noteGivenUp = (dir, request) => replaceFile(join(dir, hash(request) + '.claim.givenup'), '', { mode: 0o600, flush: true });
export const givenUp = (root, request) => existsSync(join(directory(root), hash(request) + '.claim.givenup'));

/** The request of the try that followed this one. An unrelated unreadable receipt must not hide this one: it is left out then. */
function followedBy(root, request) {
  try { return privateLaunchReceipts(root).find((r) => r.retryOf === request && r.state !== 'refused')?.request; } catch { return undefined; }
}

// An unanswered lookup is not proof that the launcher refused. Read only
// this request, even when a queue or an unrelated receipt is unavailable.
export function startStatus(root, workspace, request) {
  if (typeof request !== 'string' || !REQUEST_ID.test(request))
    throw Error('Invalid launch request ID');
  const unknown = { workspace, request, state: 'unknown', receipt: null };
  try {
    if (restoreHold(root)) return unknown;
    let row = privateLaunchReceipt(root, request);
    // Exact legacy keys win. Only executor UUIDs have a case-insensitive spelling.
    if (!row && request !== request.toLowerCase()) {
      const candidate = privateLaunchReceipt(root, request.toLowerCase());
      if (!candidate?.bound) return unknown;
      row = candidate;
      request = row.request;
    }
    if (!row) return unknown;
    if (row.workspace !== workspace || row.request !== request || !row.unit || !row.feature ||
        !Number.isFinite(Date.parse(row.at)) || restoreHold(root)) return unknown;
    const followed = followedBy(root, request);
    const origin = launchOrigin(root, row);
    const { unit, feature, state, at, answeredAt, job, session, reason, code } = row;
    return { workspace, request, state, receipt: {
      request, unit, feature, state, at,
      ...(origin && { origin }),
      ...(row.placement && { reviewedStart: true, executionVerified: !!row.execution }),
      ...linkStatus(root,row),
      ...(row.revision && { revision: row.revision }),
      ...(row.review && { review: row.review }),
      ...(row.briefSha256 && { briefSha256: row.briefSha256 }),
      ...(row.wave && { wave: row.wave }),
      ...(row.mark && { mark: row.mark }),
      ...(row.retryOf && { retryOf: row.retryOf }),
      ...(followed && { followed }),
      ...(state === 'accepted' && { answeredAt, job, session }),
      ...(state === 'refused' && { answeredAt, reason, code }),
    } };
  } catch {
    throw Error('Launch receipt unavailable. Check the original request.');
  }
}

export function launchReceipts(root) {
  const plans = new Map();
  return privateLaunchReceipts(root).map(row => ({ ...publicLaunch(row), ...linkStatus(root,row,plans) }));
}

/** Host-only. These rows include approved evidence locators and must never be serialized to a client. */
export function privateLaunchReceipts(root) {
  const dir = directory(root);
  if (!dir) return [];
  return readdirSync(dir)
    .filter((name) => /^[a-f0-9]{64}\.claim$/.test(name))
    .map(name => readClaim(join(dir, name), name))
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** Look up exactly one original claim even when another receipt requires repair. */
export function privateLaunchReceipt(root, request) {
  const dir = directory(root);
  if (!dir) return null;
  const name = hash(request) + '.claim';
  const file = join(dir, name);
  return lstatSync(file, { throwIfNoEntry: false }) ? readClaim(file, name) : null;
}
const write = (file, value) => replaceFile(file, JSON.stringify(value), { mode: 0o600, create: true, flush: true });
export function withStartLedger(root, fn) {
  const dir = directory(root, true);
  const release = acquireDirLockSync(join(dir, 'claim.lock'));
  try {
    return fn(dir);
  } finally {
    release();
  }
}
export function restoreHold(root) {
  const dir = directory(root);
  if (!dir) return null;
  if (existsSync(join(dir, 'restore.pending'))) return 'Resume the private restore before starting work';
  if (existsSync(join(dir, 'history.unknown')))
    return 'Launch history unverified. Restore a matching version 2 backup before starting work';
  return null;
}
/**
 * Record a start before it is made. `settled` = requests proven not to run: one of them may be followed (proposal.retryOf), the
 * others no longer hold their lane or feature. `launch` runs under the same lock, right after the claim is on disk, so that
 * nobody can see a claim whose launcher is about to begin and take it for one that never began. `held(receipts)` is asked again
 * under that lock with the starts as they are now: another Compose may have claimed work on the same file since the check.
 */
export function claimStart(root, proposal, { settled = new Set(), launch, held } = {}) {
  if (proposal.bound !== undefined || proposal.binding || proposal.executor) throw Error('Use the bound launch authority');
  return recordStart(root, proposal, { settled, launch, held });
}

/** Only the bound executor supplies the final under-lock authorization and request handoff. */
export function claimBoundStart(root, proposal, { launch, held }) {
  if (proposal.bound !== true || typeof held !== 'function' || typeof launch !== 'function')
    throw Error('Missing bound launch authority');
  return recordStart(root, proposal, { launch, held });
}

/** One ledger and lock for both launch paths, including the existing direct-build key space. */
function recordStart(root, proposal, { settled, launch, held }) {
  return withStartLedger(root, (dir) => {
    const hold = restoreHold(root);
    if (hold) throw Error(hold);
    const path = join(dir, hash(proposal.request));
    if (lstatSync(path + '.build', { throwIfNoEntry: false })) throw Error('Start request changed');
    const prev = privateLaunchReceipts(root);
    const same = prev.find((r) => r.request === proposal.request);
    if (same) {
      if (same.digest !== proposal.digest || same.bound !== proposal.bound) throw Error('Start request changed');
      return same;
    }
    if (lstatSync(path + '.claim.result', { throwIfNoEntry: false }) || lstatSync(path + '.claim.executor', { throwIfNoEntry: false }))
      throw Error('Incomplete start history');
    if (!proposal.bound) checkLegacyStart(prev, proposal, settled);
    const wait = held?.(proposal.bound ? prev : prev.map(publicLaunch));
    if (wait) throw Error(wait);
    const record = { ...proposal, machine: machineId(), state: 'pending', at: new Date().toISOString() };
    verifyBoundClaim(record);
    write(path + '.claim', record);
    launch?.();
    return null;
  });
}

/** PID, label or a user's give-up cannot release an enrolled request to the older authority. */
function legacyFeature(proposal) {
  const subject = proposal.review?.subject;
  if (!subject) return proposal.feature;
  const id = subject.project + ':' + subject.work;
  if (subject.workspace !== proposal.workspace || !subject.project || !subject.work ||
      ![subject.work,id].includes(proposal.feature)) throw Error('Launch subject changed');
  return id;
}

function checkLegacyStart(prev, proposal, settled) {
  const feature = legacyFeature(proposal);
  if (prev.some(r => r.bound && (r.unit === proposal.unit || r.request === proposal.retryOf ||
      r.workspace === proposal.workspace && [r.binding.subject.work,
        r.binding.subject.project + ':' + r.binding.subject.work].includes(feature))))
    throw Error('Check the previous bound start before continuing');
  const blocking = liveReceipts(prev).filter((r) => r.unit === proposal.unit ||
    (r.state === 'pending' && (r.bound !== true && r.feature === proposal.feature ||
      proposal.lane && proposal.lane === r.lane)));
  const own = blocking.find((r) => r.unit === proposal.unit);
  if (blocking.some((r) => r.bound || !settled.has(r.request)) || own?.request !== proposal.retryOf)
    throw Error('Check the previous start before continuing');
}
/** An approval that was held before the launcher was asked: keep what was asked and why it was held. Nothing was started. */
export function keepRefusal(root, approval, reason) {
  return withStartLedger(root, (dir) => {
    const { workspace, revision, feature, unit, request, digest } = approval;
    if (restoreHold(root) || [workspace, feature, unit, request, digest].some((v) => typeof v !== 'string' || !v)) return false;
    const path = join(dir, hash(request) + '.claim');
    if (existsSync(path) || existsSync(join(dir, hash(request) + '.build'))) return false;
    const at = new Date().toISOString();
    const outcome = { state: 'refused', reason, answeredAt: at };
    validateOutcome({}, outcome);
    // The outcome first: a claim without one would read as a start that got no answer.
    replaceFile(path + '.result', JSON.stringify(outcome), { mode: 0o600, flush: true });
    write(path, { workspace, revision: revision ?? null, feature, unit, request, digest, state: 'pending', at });
    return true;
  });
}
export function finishStart(root, request, result) {
  return withStartLedger(root, (dir) => {
    const path = join(dir, hash(request) + '.claim');
    const claim = read(path);
    if (claim.bound || claim.request !== request || !['accepted', 'refused'].includes(result.state))
      throw Error('Invalid launch outcome');
    const outcome = { ...result, answeredAt: new Date().toISOString() };
    validateOutcome(claim, outcome);
    write(path + '.result', outcome);
    return { ...claim, ...outcome };
  });
}

/** Save monotonic evidence before an outcome. Concurrent readers can repair only the missing result. */
export function observeBoundStart(root, original, answer) {
  return withStartLedger(root, (dir) => {
    if (restoreHold(root)) throw Error('Restore in progress');
    const row = privateLaunchReceipt(root, original.request);
    if (!row?.bound || row.digest !== original.digest) throw Error('Start request changed');
    if (row.state !== 'pending') return row;
    const file = join(dir, hash(row.request) + '.claim');
    const next = answer ? observationFor(row, answer) : row.observation;
    if (next && next.checksum !== row.observation?.checksum)
      replaceFile(file + '.executor', JSON.stringify(next), { mode: 0o600, create: !row.observation, flush: true });
    const result = boundOutcome(row, next, new Date().toISOString());
    if (result) {
      validateOutcome(row, result);
      write(file + '.result', result);
    }
    return privateLaunchReceipt(root, row.request);
  });
}
