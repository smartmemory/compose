/**
 * key-files.js: the one check whether a file may hold keys, by its name and by where its links lead.
 *
 * Every place that shows, sends or stores the text of a project document asks here before it reads. server/project-files.js
 * gives the same check on to the pages and the phone. This file imports nothing of Compose, so the command line can use it.
 */

import fs from 'node:fs';
import path from 'node:path';

// ---------------------------------------------------------------------------
// Files that hold keys, by name. The only list. Names are compared in small letters.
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
function meetsKeyName(target, noLinks = false) {
  let here = path.parse(target).root;
  let links = 0;
  const split = text => text.split(path.sep).filter(part => part && part !== '.');
  let ahead = split(target.slice(here.length));
  while (ahead.length) {
    const name = ahead.shift();
    if (name === '..') { here = path.dirname(here); continue; }
    if (KEY_FOLDERS.has(plain(name)) || (ahead.length === 0 && isKeyFile(plain(name)))) return true;
    const next = path.join(here, name);
    if (noLinks) { here = next; continue; }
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
  let real = null;
  try { real = fs.realpathSync.native(file); } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') return true; // cannot be followed, so it is not shown
  }
  if (meetsKeyName(file, real === file)) return true;
  return real !== null && real !== file && meetsKeyName(real, true);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** What a reader says instead of the text. */
export const KEYS_CODE = 'MayHoldKeys';

/** The refusal of a document that leads to such a file. It names the document asked for, never where it leads. */
export class KeyFileError extends Error {
  constructor(file) {
    super(`${path.basename(file)} leads to a file that may hold keys, so it is not read.`);
    this.name = 'KeyFileError';
    this.code = KEYS_CODE;
  }
}

const said = new Set();
/** Says once per file that its text was left out. */
export function sayHidden(file) {
  if (said.has(file)) return;
  said.add(file);
  console.warn(`[compose] ${file} may hold keys, so its content is left out`);
}

/**
 * The text of a project document. A file that may hold keys, also behind a link, is never opened.
 * @param {string} file absolute path
 * @returns {string}
 * @throws {KeyFileError} when it may hold keys, and what readFileSync throws otherwise
 */
export function readDocument(file) {
  file = path.resolve(file);
  if (!holdsKeys(file)) return fs.readFileSync(file, 'utf-8');
  sayHidden(file);
  throw new KeyFileError(file);
}

/**
 * The same for a document the work can go on without: `other` stands in when it may hold keys.
 * @param {string} file absolute path
 * @param {string|null} other
 */
export function readDocumentOr(file, other) {
  try { return readDocument(file); } catch (error) {
    if (error.code === KEYS_CODE) return other;
    throw error;
  }
}
