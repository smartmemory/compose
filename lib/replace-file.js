/**
 * replace-file.js: replace a whole file, or leave the old one whole.
 *
 * The new text goes to a file beside the old one and takes its place only when it is complete. A write that stops
 * half-way (full disk, limit, crash) leaves the old text as it was. A link stays a link: the file it points to is
 * replaced. An existing file keeps its mode, and a file nobody may write is refused, as a direct write would.
 *
 * A process killed in the middle leaves its unfinished file behind. The next write of the same file takes it away,
 * and so does the start of the server (server/unfinished-files.js).
 */
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

// A caller updating several files through different writers can guard the
// swaps and retain the exact bytes it wrote. Never infer them by reading the
// destination after rename, when another writer may already have saved.
const replacements = new AsyncLocalStorage();
export function withReplacementReceipts(receipts, write) {
  return replacements.run(receipts, write);
}

/** The file a path really names. A link to a file that does not exist yet names that file. */
export function realTarget(path) {
  try { return fs.realpathSync(path); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  let link;
  try { link = fs.readlinkSync(path); } catch { // no such file yet: the name it gets in the folder that is really meant
    const folder = dirname(path);
    return folder === path ? path : join(realTarget(folder), basename(path));
  }
  return realTarget(resolve(dirname(path), link));
}

const UNFINISHED = /\.tmp\.(\d+)\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Whether a name is that of a new text on its way to its place, never a file of the person. */
export const isUnfinishedName = (name) => UNFINISHED.test(name);

function isRunning(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code !== 'ESRCH'; }
}

/** Take away what killed processes left in a folder: of every file, or of the one named `only`. */
export function removeUnfinished(folder, only) {
  let names;
  try { names = fs.readdirSync(folder); } catch { return; } // no folder, or not ours to read: nothing to take away
  for (const name of names) {
    const mark = UNFINISHED.exec(name);
    if (!mark || (only !== undefined && name.slice(0, mark.index) !== only) || isRunning(Number(mark[1]))) continue;
    try { fs.rmSync(join(folder, name), { force: true }); } catch (err) {
      console.warn(`WARNING replace-file: ${join(folder, name)} was left by a stopped process and cannot be removed: ${err.message}`);
    }
  }
}

/** What linking answers on a disk that has no hard links. */
const NO_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK']);

/** Give the complete file its name, but only when nothing has that name yet. */
function putNew(tmp, target) {
  try { fs.linkSync(tmp, target); } catch (err) {
    if (!NO_LINKS.has(err.code)) throw err;
    if (fs.lstatSync(target, { throwIfNoEntry: false })) throw Object.assign(new Error(`EEXIST: file already exists, '${target}'`), { code: 'EEXIST', syscall: 'link', path: target });
    fs.renameSync(tmp, target);
    return;
  }
  fs.rmSync(tmp, { force: true });
}

// Said by the private builds (build-work/record.js), so that this file needs nothing of Compose.
let mayWrite = () => {};
/** `check(path, folder)` throws when a file named `path`, whose real folder is `folder`, must not be written. */
export function checkEveryReplacement(check) { mayWrite = check; }

/**
 * @param {string} path
 * @param {string | Uint8Array} text
 * @param {object} [opts]
 * @param {boolean} [opts.flush] wait until the new text is on the disk before the swap
 * @param {boolean} [opts.create] only a new file: EEXIST when anything has the name, a link included
 * @param {number} [opts.mode] mode of a file that is new; an existing one keeps its own
 * @param {() => void} [opts.check] called right before the swap; when it throws, the old text stands
 * @param {typeof fs.renameSync} [opts.rename] swap used for replacement, including by the journal fault checks
 */
export function replaceFile(path, text, { flush = false, create = false, mode, check, rename = fs.renameSync } = {}) {
  const target = create ? path : realTarget(path);
  mayWrite(resolve(path), dirname(target));
  const old = create ? undefined : fs.statSync(target, { throwIfNoEntry: false });
  if (old) fs.accessSync(target, fs.constants.W_OK);
  removeUnfinished(dirname(target), basename(target));
  const tmp = `${target}.tmp.${process.pid}.${randomUUID()}`;
  try {
    // The mode counts from the first byte on: a private text is never open to others, not even for a moment.
    fs.writeFileSync(tmp, text, { encoding: 'utf-8', flag: 'wx', flush, mode: old ? old.mode & 0o777 : mode });
    if (old) fs.chmodSync(tmp, old.mode & 0o7777);
    check?.();
    const receipt = replacements.getStore()?.get(resolve(path));
    receipt?.check();
    if (create) putNew(tmp, target);
    else rename(tmp, target);
    if (receipt) receipt.saved = Buffer.from(text);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

/** Replace a roadmap. On any failure the old text stands, and the error says so. */
export function replaceRoadmap(path, text, check) {
  try {
    replaceFile(path, text, { flush: true, check });
  } catch (cause) {
    const err = new Error(`${basename(path)} was not changed: the new text could not be written (${cause.code ?? cause.message})`, { cause });
    err.code = 'ROADMAP_NOT_REPLACED';
    throw err;
  }
}
