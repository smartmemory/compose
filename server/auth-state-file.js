/**
 * auth-state-file.js: reading and writing the pairing file.
 *
 * A missing file is a fresh start. Anything else that is not a good pairing file (damaged, empty, a link, a
 * folder, a wrong shape) is refused: reading it as "no phones yet" would write a new file over the old one.
 */

import {
  appendFileSync, closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync,
  readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

export const STATE_FILE = 'remote-auth.json';
export const AUDIT_FILE = 'remote-auth-audit.log';

/** What a person on any screen reads. It names no path: the console line on the computer does. */
export const PAIRING_DAMAGED_TEXT = 'Phone access is off because the pairing file on the computer cannot be read. '
  + 'On the computer, put back a good copy or move the file away, restart Compose, then pair the phone again.';

export class PairingStateError extends Error {
  constructor(path, reason) {
    super(PAIRING_DAMAGED_TEXT);
    this.name = 'PairingStateError';
    this.code = 'PairingDamaged';
    this.detail = 'The pairing file ' + path + ' ' + reason + '. Nothing was changed in it.';
  }
}

// ---------------------------------------------------------------------------
// Git ignore rules
// ---------------------------------------------------------------------------

/** Keep state and in-flight replacements out of the project's Git history. Never follow a project-supplied link. */
export function ignoreAuthFiles(dir) {
  const path = join(dir, '.gitignore');
  const fd = openSync(path, constants.O_RDWR | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o644);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw Error('Expected a regular data ignore file');
    const existing = readFileSync(fd, 'utf8');
    const rules = new Set(existing.split(/\r?\n/));
    const missing = ['/remote-auth.json', '/remote-auth.json.*', '/remote-auth-audit.log'].filter(rule => !rules.has(rule));
    if (missing.length) {
      const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
      appendFileSync(fd, prefix + missing.join('\n') + '\n');
    }
  } finally { closeSync(fd); }
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

/** Open the pairing file. Null when there is none. A link is never followed, also one that leads nowhere. */
function openState(path) {
  try { lstatSync(path); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new PairingStateError(path, 'cannot be opened (' + error.code + ')');
  }
  let fd;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
  catch (error) {
    throw new PairingStateError(path, error.code === 'ELOOP' ? 'is a link, not a file' : 'cannot be opened (' + error.code + ')');
  }
  const stat = fstatSync(fd);
  if (stat.isFile() && stat.nlink === 1) return { fd, stat };
  closeSync(fd);
  throw new PairingStateError(path, 'is not a file of its own');
}

const goodDevice = (device) => device !== null && typeof device === 'object' && typeof device.id === 'string' && device.id !== '';
const goodState = (state) => state !== null && typeof state === 'object'
  && Array.isArray(state.devices) && state.devices.every(goodDevice);

/** The saved state, or null when there is no file. Throws PairingStateError for anything else. */
export function readAuthState(dir) {
  const path = join(dir, STATE_FILE);
  const opened = openState(path);
  if (!opened) return null;
  let text;
  try { text = readFileSync(opened.fd, 'utf8'); } finally { closeSync(opened.fd); }
  if (!text.trim()) throw new PairingStateError(path, 'is empty');
  let state = null;
  try { state = JSON.parse(text); } catch { /* reported below, without its content */ }
  if (!goodState(state)) throw new PairingStateError(path, 'is damaged');
  return state;
}

/** Older versions kept the secret that signs a phone's sign-in in this file. It is taken out and never used again. */
export function dropSavedSecret(dir) {
  const state = readAuthState(dir);
  if (!state || !('secret' in state)) return;
  writeAuthState(dir, state);
  console.warn('[compose] The secret for the sign-in of phones was taken out of the pairing file. Paired phones stay paired.');
}

/** Make an existing pairing file private and ignored by Git. */
export function secureExistingState(dir) {
  const opened = openState(join(dir, STATE_FILE));
  if (!opened) return;
  try {
    if ((opened.stat.mode & 0o777) !== 0o600) fchmodSync(opened.fd, 0o600);
  } finally { closeSync(opened.fd); }
  ignoreAuthFiles(dir);
}

// ---------------------------------------------------------------------------
// Write
// ---------------------------------------------------------------------------

/** Replace the file in one step. It is private before its first byte is written, and a signing secret never gets into it. */
export function writeAuthState(dir, { secret: _never, ...state }) {
  mkdirSync(dir, { recursive: true });
  ignoreAuthFiles(dir);
  const target = join(dir, STATE_FILE);
  const tmp = target + '.' + randomBytes(12).toString('hex') + '.tmp';
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    try { writeFileSync(fd, JSON.stringify(state, null, 2)); }
    finally { closeSync(fd); }
    renameSync(tmp, target);
  } catch (error) {
    unlinkSync(tmp);
    throw error;
  }
}
