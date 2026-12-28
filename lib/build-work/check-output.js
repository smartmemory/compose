/** Files that a test run leaves in the private copy are not work of the build. Without this they would be merged, or hold the merge. */
import { rmSync } from 'node:fs';
import { git } from './git.js';
import { assertOwned } from './record.js';
import { pendingFiles } from './seal.js';
import { regularPath } from './setup.js';

const pending = root => {
  const { staged, unstaged } = pendingFiles(root);
  return new Set([...staged, ...unstaged]);
};

/** Taken directly before the checks, while no agent is at work in the copy. */
export const beforeChecks = work => pending(work.root);

/** Take away what the checks added or changed. A file that was already part of the work stays as it is now. */
export function dropCheckOutput(work, before) {
  assertOwned(work);
  const { root } = work;
  const made = [...pending(root)].filter(file => !before.has(file));
  if (!made.length) return [];
  const known = new Set(git(root, ['ls-files', '-z', '--', ...made]).split('\0').filter(Boolean));
  if (known.size) git(root, ['restore', '--staged', '--worktree', '--', ...known]);
  for (const file of made) if (!known.has(file)) rmSync(regularPath(root, file), { recursive: true, force: true });
  console.warn('[build] The checks wrote ' + made.slice(0, 8).join(', ') + (made.length > 8 ? ' and ' + (made.length - 8) + ' more' : '') +
    ' in the build folder. These files are not part of the work and were taken away. List them in .gitignore to stop this note.');
  return made;
}
