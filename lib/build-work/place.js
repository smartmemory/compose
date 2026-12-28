/** Where a tool of an agent stands. Asked of the folder itself: an agent may start its tools without the build's environment. */
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { git } from './git.js';
import { contains } from './record.js';

/** The Git folder around a path and the repository it belongs to. A parallel task has a folder of its own beside the copy. */
function repositoryAround(path) {
  for (let top = path; ; top = dirname(top)) {
    const mark = join(top, '.git');
    if (existsSync(mark)) {
      if (statSync(mark).isDirectory()) return { top, root: top };
      const linked = /^gitdir: (.+)\/\.git\/worktrees\/[^/]+$/m.exec(readFileSync(mark, 'utf8'));
      return linked && { top, root: linked[1] };
    }
    if (top === dirname(top)) return null;
  }
}

/** The private copy around a folder: its `project`, and `folder`, the place of the project in it. Null outside of one. */
export function copyAround(path = process.cwd()) {
  const found = repositoryAround(realpathSync(path));
  if (!found || basename(found.root) !== 'repo') return null;
  const parent = dirname(found.root);
  if (dirname(parent) !== join(realpathSync(homedir()), '.compose', 'builds')) return null;
  const { project, target } = JSON.parse(readFileSync(join(parent, 'owner.json'), 'utf8'));
  // A project that keeps its code in another repository has no place in the copy of that repository.
  return { project, folder: contains(target, project) ? join(found.top, relative(target, project)) : null };
}

/** The folder a file of the project is read from: the copy during a build of this project, else the project. */
export function workFolder(project, file, path) {
  const copy = copyOf(project, path);
  return copy?.folder && !ignored(copy.folder, file) ? copy.folder : project;
}

/**
 * The same folder for a writer. A build leaves the project as it is until its work is merged, so a file that no merge
 * would bring back is refused: one that Git ignores, or one of a project whose code is in another repository.
 */
export function writeFolder(project, file, path) {
  const copy = copyOf(project, path);
  if (!copy) return project;
  if (!copy.folder) refuse(file + ' belongs to the project, and this build changes the code of another repository');
  if (ignored(copy.folder, file)) refuse(file + ' is ignored by Git, so it is never a part of the result of this build');
  return copy.folder;
}

/** For a writer whose files are the memory of the whole project, never the result of one build. */
export function outsideBuild(project, what, path) {
  if (copyOf(project, path)) refuse('A build does not write ' + what + ' of the project');
  return project;
}

const refuse = why => {
  throw Object.assign(new Error(why + '. Nothing was written. Go on with the task, name the text in your answer, and add it in the project after the merge.'),
    { code: 'BUILD_WRITE_REFUSED' });
};

function copyOf(project, path) {
  const copy = copyAround(path);
  return copy?.project === realpathSync(project) ? copy : null;
}

// check-ignore takes no literal path. Ours are plain names.
const ignored = (folder, file) => git(folder, ['check-ignore', '-q', '--', file], { allow: [1], env: { GIT_LITERAL_PATHSPECS: '0' } }) !== null;
