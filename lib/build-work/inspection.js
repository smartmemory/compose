/** Read a retained checkout without staging, writing into it or following a link into another folder. */
import { createHash } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readlinkSync, readSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { filesBetween, git, head, targetTip } from './git.js';
import { reasonOf } from './held.js';
import { digest } from './inputs.js';
import { assertOwned } from './record.js';
import { privateChanges } from './runtime.js';
import { pendingFiles } from './seal.js';

/** The copy as it is now. `copyRevision` covers its commit, the index and the content of every change, also beyond what a page lists. */
export function inspectCopy(work) {
  assertOwned(work);
  const commit = head(work.root);
  const pending = pendingFiles(work.root);
  const files = privateChanges(work, pending, commit).sort();
  const staged = git(work.root, ['diff', '--cached', '--raw', '--no-abbrev', '--no-renames', '-z', '--']);
  const edits = [...new Set([...pending.staged, ...pending.unstaged])].sort().map(file => changedFile(work.root, file));
  const copyRevision = digest(JSON.stringify([work.id, commit, staged, edits, files]));
  return { commit, files, copyRevision };
}

// A missing destination prevents a merge. It does not prevent inspecting a stranded copy for discard.
export function inspectDestination(work) {
  try {
    const destination = targetTip(work);
    return { destination, files: filesBetween(work.target, work.base, destination).sort() };
  } catch (error) {
    console.warn('[build] WARNING: the branch that should receive ' + work.code + ' could not be read, so a merge cannot be reviewed. ' + reasonOf(error));
    return { destination: null, files: null };
  }
}

/** Refuse an action on anything else than what the person inspected. Called with the claim of the item held. */
export function checkInspection(work, expected, kind) {
  // Receipt-only callers act on the present checkout. An inspection is never silently downgraded to that request.
  if (expected.copyRevision === undefined && expected.destination === undefined) return;
  if (kind === 'discard' && expected.destination !== undefined)
    throw new Error('Use the discard review for this copy.');
  if (expected.copyRevision === 'absent' && kind === 'discard') {
    if (!existsSync(work.root)) return;
    throw new Error('The private copy changed. Inspect the restored folder before discarding it.');
  }
  if (inspectCopy(work).copyRevision !== expected.copyRevision)
    throw new Error('The private copy changed since inspection. Inspect the current files and decide again.');
  if (kind === 'merge' && (!expected.destination || targetTip(work) !== expected.destination))
    throw new Error('The destination changed since inspection. Review the new changes before merging.');
}

// The state of one changed path

/** A link or a file in the place of a parent folder: Git itself calls everything below it removed. Never read through it. */
function parentGone(root, file) {
  for (let parent = dirname(file); parent !== '.'; parent = dirname(parent)) {
    if (!lstatSync(join(root, parent), { throwIfNoEntry: false })?.isDirectory()) return true;
  }
  return false;
}

// A repository inside the copy is one path for Git. Its own Git settings are never used: an agent can have written them.
function folderState(path) {
  const info = lstatSync(path);
  const own = [info.mode, info.ino, info.size, info.mtimeMs, info.ctimeMs];
  if (!info.isDirectory()) return own;
  return [own, readdirSync(path).sort().map(name => [name, folderState(join(path, name))])];
}

// A path can be untracked, staged with different working bytes, missing, or a link. The names alone do not identify it.
function changedFile(root, file) {
  if (parentGone(root, file)) return [file, 'removed'];
  const path = join(root, file);
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return [file, 'removed'];
  if (info.isSymbolicLink()) return [file, 'link', readlinkSync(path, { encoding: 'buffer' }).toString('base64')];
  if (!info.isFile()) return [file, 'other', folderState(path)];
  try {
    return [file, ...fileState(path, info)];
  } catch (error) {
    if (error.code !== 'EACCES') throw error;
    return [file, 'unreadable', folderState(path)]; // its times and its place on the disk still show a change
  }
}

function fileState(path, info) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const hash = createHash('sha256');
    const bytes = Buffer.allocUnsafe(65536);
    for (let n; (n = readSync(fd, bytes, 0, bytes.length, null));) hash.update(bytes.subarray(0, n));
    const read = fstatSync(fd);
    if (info.ino !== read.ino || info.ctimeMs !== read.ctimeMs) throw new Error('The copy changed while it was being read. Inspect it again.');
    return [read.mode, hash.digest('hex')];
  } finally { closeSync(fd); }
}
