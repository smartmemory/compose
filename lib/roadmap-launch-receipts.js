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
export function launchReceipts(root) {
  const dir = directory(root);
  if (!dir) return [];
  return readdirSync(dir)
    .filter((name) => /^[a-f0-9]{64}\.claim$/.test(name))
    .map((name) => {
      const file = join(dir, name);
      const claim = read(file);
      if (hash(claim.request) + '.claim' !== name) throw Error('Receipt identity changed');
      return existsSync(file + '.result') ? { ...claim, ...read(file + '.result') } : claim;
    })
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
    write(path + '.result', outcome);
    return { ...claim, ...outcome };
  });
}
