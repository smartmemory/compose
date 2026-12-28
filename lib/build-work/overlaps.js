/** Find what a person has in the way of a merge before the merge starts. Ignored files count, they are still theirs. */
import { lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { paths } from './git.js';
import { pendingFiles } from './seal.js';

function look(path) {
  try { return lstatSync(path); } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
    throw error;
  }
}

function obstacle(target, file, tracked, inodes) {
  const own = info => inodes.has(info.dev + ':' + info.ino); // the same file under a name that differs only in case
  const here = look(join(target, file));
  if (here?.isDirectory()) return paths(target, 'ls-files', '-o', '-z', '--', file)[0] ?? null;
  if (here) return own(here) ? null : file;
  for (let folder = dirname(file); folder !== '.'; folder = dirname(folder)) {
    const info = look(join(target, folder));
    if (info && !info.isDirectory() && !tracked.has(folder)) return folder;
  }
  return null;
}

/** Files of the person which the change from `previous` would replace. */
export function filesInTheWay(target, files, previous) {
  const drafts = pendingFiles(target);
  const touched = new Set(files);
  const mine = [...drafts.staged, ...drafts.unstaged];
  const found = mine.filter(name => touched.has(name));
  const tracked = new Set(paths(target, 'ls-tree', '-r', '--name-only', '-z', previous));
  const inodes = new Set(files.filter(file => tracked.has(file)).map(file => look(join(target, file)))
    .filter(Boolean).map(info => info.dev + ':' + info.ino));
  for (const file of files) {
    if (tracked.has(file)) continue;
    const blocked = obstacle(target, file, tracked, inodes);
    if (blocked) found.push(blocked);
  }
  return [...new Set(found)];
}
