/**
 * project-files.js: the one check for every place that hands a project file to a page or a phone, or saves one.
 *
 * What counts is where a path really leads, not how it is spelled: links are followed first, and the disk's own
 * spelling of the name is compared. A link that stays inside the project works like the file it leads to.
 *
 * A phone gets no file that holds keys by its name (KEY_FILES, KEY_FOLDERS below). Every function that gives a file out
 * or names one takes `forPhone` and throws without it, so no route can leave the question open. auth-middleware.js
 * fromPhone() answers it for a request.
 */

import fs from 'node:fs';
import path from 'node:path';

import { getDataDir, getStartupRoot } from './project-root.js';
import { AUDIT_FILE, STATE_FILE } from './auth-state-file.js';

const OUTSIDE = 'path outside project';
const PRIVATE = 'This file is private to Compose and is not shown or changed here.';

/** What a phone reads instead of a file that may hold keys. */
export const COMPUTER_ONLY = 'This file may hold keys, so it opens only on the computer.';
export const COMPUTER_ONLY_CODE = 'ComputerOnly';

/** A refusal with the HTTP status the route answers, and a code when a page has to tell it from other refusals. */
export class ProjectFileError extends Error {
  constructor(status, message, code) {
    super(message);
    this.name = 'ProjectFileError';
    this.status = status;
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Files that hold keys, by name. The only list for phones. Names are compared in small letters.
// ---------------------------------------------------------------------------

/** Everything below a folder of this name. */
const KEY_FOLDERS = new Set(['.ssh', '.aws', '.gnupg', '.git']);
const KEY_NAMES = new Set(['.env', 'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa', '.netrc', '.npmrc', '.pypirc', '.git-credentials']);
const KEY_ENDINGS = ['.env', '.pem', '.key', '.p12', '.pfx', '.jks'];
/** Templates without values. */
const OPEN_NAMES = new Set(['.env.example', '.env.sample', '.env.template']);
const MOST_LINKS = 40;

/** One spelling for names the disk takes as the same. */
const plain = name => name.normalize('NFKC').toLowerCase();

function isKeyFile(name) {
  if (OPEN_NAMES.has(name)) return false;
  return KEY_NAMES.has(name) || name.startsWith('.env.') || KEY_ENDINGS.some(ending => name.endsWith(ending));
}

/** Follows the path one name at a time, links included. True when a name on the way is on the list. */
function meetsKeyName(target) {
  let here = path.parse(target).root;
  let links = 0;
  const split = text => text.split(path.sep).filter(part => part && part !== '.');
  let ahead = split(target.slice(here.length));
  while (ahead.length) {
    const name = ahead.shift();
    if (name === '..') { here = path.dirname(here); continue; }
    if (KEY_FOLDERS.has(plain(name)) || (ahead.length === 0 && isKeyFile(plain(name)))) return true;
    const next = path.join(here, name);
    let link;
    try { link = fs.readlinkSync(next); } catch { here = next; continue; } // no link, or nothing there
    if (++links > MOST_LINKS) return true;
    if (path.isAbsolute(link)) here = path.parse(link).root;
    ahead = [...split(path.isAbsolute(link) ? link.slice(here.length) : link), ...ahead];
  }
  return false;
}

/**
 * Whether a file holds keys by its name: the name asked for, the name of every link on the way, or the name on the disk.
 * @param {string} file absolute path; the file does not have to exist
 */
export function holdsKeys(file) {
  if (meetsKeyName(file)) return true;
  let real;
  try { real = realPath(file); } catch { return true; } // cannot be followed, so it is not shown
  return real !== null && meetsKeyName(real);
}

// ---------------------------------------------------------------------------
// Where a path leads
// ---------------------------------------------------------------------------

/** The path as the disk spells it, all links followed. Null when nothing is there. */
function realPath(target) {
  try { return fs.realpathSync.native(target); } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw new ProjectFileError(403, OUTSIDE); // a link in a circle, a folder without rights
  }
}

function isInside(root, target) {
  const rel = path.relative(root, target);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

/** Pairing files under any folder, and everything in a Compose data folder. Takes a path with its links followed. */
function isPrivate(real) {
  const parts = real.toLowerCase().split(path.sep);
  if (parts.some((part, i) => part === '.compose' && parts[i + 1] === 'data')) return true;
  const name = parts[parts.length - 1];
  if (name === STATE_FILE || name.startsWith(STATE_FILE + '.') || name === AUDIT_FILE) return true;
  // The data folder can be reached under another name when .compose itself is a link.
  return [getDataDir(), path.join(getStartupRoot(), '.compose', 'data')].some(dir => {
    const data = realPath(dir);
    return data !== null && (real === data || isInside(data, real));
  });
}

/**
 * The real path of one file of the project, checked. A file that does not exist yet is allowed when its folder does.
 * @param {string} root the folder the file has to be in
 * @param {string} name path below that folder
 * @param {boolean} forPhone whether the file goes to a phone or comes from one
 * @returns {string}
 * @throws {ProjectFileError}
 */
export function resolveProjectFile(root, name, forPhone) {
  if (typeof forPhone !== 'boolean') throw new TypeError('Say whether this file goes to a phone.');
  if (typeof name !== 'string' || name.includes('\0')) throw new ProjectFileError(403, OUTSIDE);
  const asked = path.resolve(root, name);
  if (!isInside(path.resolve(root), asked)) throw new ProjectFileError(403, OUTSIDE);
  if (forPhone && holdsKeys(asked)) throw new ProjectFileError(403, COMPUTER_ONLY, COMPUTER_ONLY_CODE);
  const base = realPath(root);
  if (base === null) throw new ProjectFileError(404, 'file not found');

  let real = realPath(asked);
  if (real === null) {
    // A link that leads nowhere is not a new file: saving would make one wherever it points.
    if (fs.lstatSync(asked, { throwIfNoEntry: false })) throw new ProjectFileError(403, OUTSIDE);
    const folder = realPath(path.dirname(asked));
    if (folder === null) throw new ProjectFileError(404, 'The folder of this file does not exist.');
    real = path.join(folder, path.basename(asked));
  }
  if (!isInside(base, real)) throw new ProjectFileError(403, OUTSIDE);
  if (isPrivate(real)) throw new ProjectFileError(403, PRIVATE);
  // Asked again of the file that is opened: a link may have changed since the first look.
  if (forPhone && holdsKeys(real)) throw new ProjectFileError(403, COMPUTER_ONLY, COMPUTER_ONLY_CODE);
  return real;
}

// ---------------------------------------------------------------------------
// Read and write
// ---------------------------------------------------------------------------

/**
 * Open the file, then look again where the path leads. A folder that was exchanged for a link in between shows
 * here, before the first byte is read or changed. Null when a saver put a new file in its place: open that one.
 */
function openOnce(root, name, flags, forPhone) {
  const real = resolveProjectFile(root, name, forPhone);
  const { O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  let fd;
  try { fd = fs.openSync(real, flags | O_NOFOLLOW | O_NONBLOCK); } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw new ProjectFileError(404, 'file not found');
    if (error.code === 'ELOOP' || error.code === 'EISDIR') throw new ProjectFileError(403, OUTSIDE);
    throw error;
  }
  try {
    const open = fs.fstatSync(fd);
    // A second name of the same file (hard link) could be a file from outside.
    if (!open.isFile() || open.nlink > 1) throw new ProjectFileError(403, OUTSIDE);
    const now = fs.lstatSync(resolveProjectFile(root, name, forPhone), { throwIfNoEntry: false });
    if (now && now.ino === open.ino && now.dev === open.dev) return fd;
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
  fs.closeSync(fd);
  return null;
}

function openChecked(root, name, flags, forPhone) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const fd = openOnce(root, name, flags, forPhone);
    if (fd !== null) return fd;
  }
  throw new ProjectFileError(409, 'The file keeps changing. Try again in a moment.');
}

export function readProjectFile(root, name, forPhone) {
  const fd = openChecked(root, name, fs.constants.O_RDONLY, forPhone);
  try { return fs.readFileSync(fd, 'utf8'); } finally { fs.closeSync(fd); }
}

export function writeProjectFile(root, name, content, forPhone) {
  const { O_WRONLY, O_CREAT } = fs.constants;
  const fd = openChecked(root, name, O_WRONLY | O_CREAT, forPhone);
  try {
    fs.ftruncateSync(fd);
    fs.writeFileSync(fd, content, 'utf8');
  } finally { fs.closeSync(fd); }
}

/** True when the file may be named in a list of project files. */
export function isListable(root, name, forPhone) {
  try {
    const stat = fs.lstatSync(resolveProjectFile(root, name, forPhone));
    return stat.isFile() && stat.nlink === 1;
  } catch (error) {
    if (error instanceof TypeError) throw error; // the caller did not say who asks
    return false;
  }
}

/** Compose's own state file, read only when it is a plain file. A link there would send another file's text to pages. */
export function readPlainFile(file) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Expected a plain file');
    return fs.readFileSync(fd, 'utf8');
  } finally { fs.closeSync(fd); }
}
