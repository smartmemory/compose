/** State for a shared document belongs to its physical destination. Two
 * workspaces using different links must still wait for the same writer. */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { realTarget } from './replace-file.js';

// Resolve the existing prefix too, so a link to a folder works before the
// document has a name on disk. Do not create missing document folders here.
function physicalPath(path) {
  const target = realTarget(path);
  const parent = dirname(target);
  if (target === parent) return target;
  try { return join(realpathSync(parent), relative(parent, target)); }
  catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return join(physicalPath(parent), relative(parent, target));
  }
}

// Keep coordination beside the physical document, even inside a monorepo.
// Creating .compose anywhere would enroll that repository as a workspace.
function stateFolder(parent) {
  const folder = join(parent, '.compose-documents');
  mkdirSync(folder, { recursive: true });
  const ignore = join(folder, '.gitignore');
  if (!existsSync(ignore)) {
    try { writeFileSync(ignore, '*\n', { flag: 'wx' }); }
    catch (err) { if (err.code !== 'EEXIST') throw err; }
  }
  return folder;
}

/** Resolve the shared target first, including links from another working tree.
 * Outside a repository a successful write removes its adjacent state. */
export function documentState(path, kind) {
  const target = physicalPath(resolve(path));
  const adjacent = join(dirname(target), '.' + basename(target) + '.compose-' + kind);
  for (let root = dirname(target); ; root = dirname(root)) {
    const git = lstatSync(join(root, '.git'), { throwIfNoEntry: false });
    if (git?.isDirectory() || git?.isFile()) {
      // A .git file marks a linked checkout. We never open it or follow its pointer.
      const key = createHash('sha256').update(relative(root, target)).digest('hex');
      if (kind === 'journal.pending') {
        if (existsSync(adjacent)) return adjacent;
        // A note may have been written before its list was updated. Look
        // for an outstanding receipt without creating the old folder.
        const prior = join(root, '.compose', 'data', 'documents', key + '.' + kind);
        if (existsSync(prior)) return prior;
      }
      return join(stateFolder(dirname(target)), key + '.' + kind);
    }
    if (root === dirname(root)) return adjacent;
  }
}
