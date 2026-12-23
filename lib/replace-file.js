/**
 * replace-file.js: replace a whole file, or leave the old one whole.
 *
 * The new text goes to a file beside the old one and takes its place only when it is complete. A write that stops
 * half-way (full disk, limit, crash) leaves the old text as it was. A link stays a link: the file it points to is
 * replaced. An existing file keeps its mode, and a file nobody may write is refused, as a direct write would.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

/** The file a path really names. A link to a file that does not exist yet names that file. */
function realTarget(path) {
  try { return fs.realpathSync(path); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  let link;
  try { link = fs.readlinkSync(path); } catch { return path; }
  return realTarget(resolve(dirname(path), link));
}

/**
 * @param {string} path
 * @param {string} text
 * @param {{flush?: boolean}} [opts] flush: wait until the new text is on the disk before the swap
 */
export function replaceFile(path, text, { flush = false } = {}) {
  const target = realTarget(path);
  const old = fs.statSync(target, { throwIfNoEntry: false });
  if (old) fs.accessSync(target, fs.constants.W_OK);
  const tmp = `${target}.tmp.${process.pid}.${randomUUID()}`;
  try {
    fs.writeFileSync(tmp, text, { encoding: 'utf-8', flag: 'wx', flush });
    if (old) fs.chmodSync(tmp, old.mode & 0o7777);
    fs.renameSync(tmp, target);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

/** Replace a roadmap. On any failure the old text stands, and the error says so. */
export function replaceRoadmap(path, text) {
  try {
    replaceFile(path, text, { flush: true });
  } catch (cause) {
    const err = new Error(`${basename(path)} was not changed: the new text could not be written (${cause.code ?? cause.message})`, { cause });
    err.code = 'ROADMAP_NOT_REPLACED';
    throw err;
  }
}
