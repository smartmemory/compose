/** Work that a run could not put into the files (a replaced or clashing step) outlives the copy it was written in. */
import { lstatSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { replaceFile } from '../replace-file.js';

const place = join('.compose', 'data', 'unmerged');

// Agents can write in the copy. Only plain files are taken, never what a link points at.
function plainFiles(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat?.isFile()) return [path];
  return stat?.isDirectory() ? readdirSync(path).flatMap(name => plainFiles(join(path, name))) : [];
}

const holdsPlainFolder = cwd => ['.compose', join('.compose', 'data'), place]
  .every(part => lstatSync(join(cwd, part), { throwIfNoEntry: false })?.isDirectory());

/**
 * Bring it to the same path in the project, where the notes and the journal of the run say it is. Call this before the copy
 * goes. It throws when a piece cannot be written, so the copy with the only version stays.
 */
export function bringKeptWork(work) {
  if (!holdsPlainFolder(work.cwd)) return;
  for (const file of plainFiles(join(work.cwd, place))) {
    const content = readFileSync(file);
    const wanted = join(work.project, relative(work.cwd, file));
    let to = wanted;
    for (let n = 1; existsSync(to) && !readFileSync(to).equals(content); n++) { // never over what is there
      to = wanted + '.' + work.id + (n > 1 ? '-' + n : '');
    }
    mkdirSync(dirname(to), { recursive: true });
    replaceFile(to, content, { flush: true });
  }
}
