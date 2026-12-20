// Append a claim before asking the ops launcher. A lost answer never permits a second start.
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { hash } from './roadmap-journal.js';
import { acquireDirLockSync } from './dir-lock.js';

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
  if (!lstatSync(resultFile, { throwIfNoEntry: false })) return claim;
  const result = read(resultFile);
  validateOutcome(claim, result);
  return { ...claim, ...result };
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

// An unanswered lookup is not proof that the launcher refused. Read only
// this request, even when a queue or an unrelated receipt is unavailable.
export function startStatus(root, workspace, request) {
  if (typeof request !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(request))
    throw Error('Invalid launch request ID');
  const unknown = { workspace, request, state: 'unknown', receipt: null };
  try {
    if (restoreHold(root)) return unknown;
    const dir = directory(root);
    if (!dir) return unknown;
    const name = hash(request) + '.claim';
    const file = join(dir, name);
    if (!lstatSync(file, { throwIfNoEntry: false })) return unknown;
    const row = readClaim(file, name);
    if (row.workspace !== workspace || row.request !== request || !row.unit || !row.feature ||
        !Number.isFinite(Date.parse(row.at)) || restoreHold(root)) return unknown;
    const { unit, feature, state, at, answeredAt, job, session, reason, code } = row;
    return { workspace, request, state, receipt: {
      request, unit, feature, state, at,
      ...(row.revision && { revision: row.revision }),
      ...(row.review && { review: row.review }),
      ...(row.briefSha256 && { briefSha256: row.briefSha256 }),
      ...(row.wave && { wave: row.wave }),
      ...(row.mark && { mark: row.mark }),
      ...(state === 'accepted' && { answeredAt, job, session }),
      ...(state === 'refused' && { answeredAt, reason, code }),
    } };
  } catch {
    throw Error('Launch receipt unavailable. Check the original request.');
  }
}

export function launchReceipts(root) {
  const dir = directory(root);
  if (!dir) return [];
  return readdirSync(dir)
    .filter((name) => /^[a-f0-9]{64}\.claim$/.test(name))
    .map(name => readClaim(join(dir, name), name))
    .sort((a, b) => b.at.localeCompare(a.at));
}
const write = (file, value) => writeFileSync(file, JSON.stringify(value), { mode: 0o600, flag: 'wx', flush: true });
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
export function claimStart(root, proposal) {
  return withStartLedger(root, (dir) => {
    const hold = restoreHold(root);
    if (hold) throw Error(hold);
    const prev = launchReceipts(root);
    const same = prev.find((r) => r.request === proposal.request);
    if (same) {
      if (same.digest !== proposal.digest) throw Error('Start request changed');
      return same;
    }
    if (
      prev.some(
        (r) =>
          (r.unit === proposal.unit ||
            (r.state === 'pending' &&
              (r.feature === proposal.feature || (proposal.lane && proposal.lane === r.lane)))) &&
          r.state !== 'refused',
      )
    )
      throw Error('Check the previous start before continuing');
    const record = { ...proposal, state: 'pending', at: new Date().toISOString() };
    write(join(dir, hash(proposal.request) + '.claim'), record);
    return null;
  });
}
export function finishStart(root, request, result) {
  return withStartLedger(root, (dir) => {
    const path = join(dir, hash(request) + '.claim');
    const claim = read(path);
    if (claim.request !== request || !['accepted', 'refused'].includes(result.state))
      throw Error('Invalid launch outcome');
    const outcome = { ...result, answeredAt: new Date().toISOString() };
    validateOutcome(claim, outcome);
    write(path + '.result', outcome);
    return { ...claim, ...outcome };
  });
}
