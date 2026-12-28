/**
 * Submodules and other repositories inside a project. Their code is not in the project's own Git, so a private copy has an empty folder
 * there and a merge cannot bring changes back.
 */
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { git, paths } from './git.js';
import { WorkHeld } from './held.js';

const SWITCH = 'COMPOSE_BUILD_WITHOUT_SUBMODULES';
const filled = path => Boolean(lstatSync(path, { throwIfNoEntry: false })?.isDirectory() && readdirSync(path).length);
const named = files => files.slice(0, 5).join(', ') + (files.length > 5 ? ' and ' + (files.length - 5) + ' more' : '');

/** Before anything is copied or paid for. A submodule that is empty in the project too is no difference. */
export function checkSubmodules(work, env = process.env) {
  const found = paths(work.target, 'ls-tree', '-r', '-z', '--full-tree', work.base).filter(row => row.startsWith('160000 '))
    .map(row => row.slice(row.indexOf('\t') + 1)).filter(file => filled(join(work.target, file)));
  if (!found.length) return;
  if (!['1', 'true'].includes(env[SWITCH])) {
    throw new Error('This project has code in submodules (' + named(found) + '), and a build works in a copy that does not have it. No agent was started. ' +
      'If the build does not need that code, set ' + SWITCH + '=1 and start again. Its folders are then empty in the build.');
  }
  console.warn('[build] WARNING: the submodules ' + named(found) + ' are empty in this build, because ' + SWITCH + ' is set.');
}

/** After staging. What a build wrote in another repository would be missing in the merge, so the person decides first. */
export function checkOtherRepositories(root) {
  const changed = paths(root, 'diff', '--cached', '--raw', '--no-abbrev', '--no-renames', '-z', '--');
  const repositories = changed.filter((_, i) => i % 2 === 1 && /^:(?:160000 |[0-7]+ 160000 )/.test(changed[i - 1]));
  if (repositories.length) {
    git(root, ['reset', '-q', '--', ...repositories]); // the next try looks at the files again
    throw new WorkHeld('The build made or changed a repository of its own in ' + named(repositories) + ', and a merge does not bring its files. Nothing was merged. ' +
      'To take the files as part of the project, remove the .git there in ' + root + ', then merge again.', { hold: { kind: 'checks' } });
  }
  const stray = paths(root, 'ls-files', '-s', '-z').filter(row => row.startsWith('160000 ')).map(row => row.slice(row.indexOf('\t') + 1))
    .filter(file => filled(join(root, file)));
  if (stray.length) {
    throw new WorkHeld('The build wrote in ' + named(stray) + ', the folder of a submodule, and a merge does not bring those files. Nothing was merged. ' +
      'Move what you need out of that folder in ' + root + ' and empty it, then merge again.', { hold: { kind: 'checks' } });
  }
}
