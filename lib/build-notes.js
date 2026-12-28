/**
 * build-notes.js: the small notes a build keeps for itself while it runs (which review lenses found something, which test
 * files there were before coverage, how often a repair was tried). Builds of two items run side by side, so each item has a
 * folder of its own. One item never has two running builds (lib/build-start-claim.js).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { replaceFile } from './replace-file.js';

const FOLDER = 'build-notes';

/** The path a prompt names, from the project's folder. */
export const notePath = (code, name) => posix.join('.compose', 'data', FOLDER, encodeURIComponent(code), name);

export const noteFile = (composeDir, code, name) => join(composeDir, 'data', FOLDER, encodeURIComponent(code), name);

/** The note as it was written, or null when there is none that can be read. */
export function readNote(composeDir, code, name) {
  try { return JSON.parse(readFileSync(noteFile(composeDir, code, name), 'utf8')); } catch { return null; }
}

export function writeNote(composeDir, code, name, value) {
  mkdirSync(join(composeDir, 'data', FOLDER, encodeURIComponent(code)), { recursive: true });
  writeFileSync(join(composeDir, 'data', FOLDER, '.gitignore'), '*\n'); // never part of a change, like the start claims
  replaceFile(noteFile(composeDir, code, name), JSON.stringify(value, null, 2));
}

export const dropNote = (composeDir, code, name) => rmSync(noteFile(composeDir, code, name), { force: true });
