/**
 * tracked-sign-in.js: is a private sign-in file of this project tracked by Git?
 * Reads the names Git tracks, never the content of a file, and changes nothing in Git.
 */
import { gitText } from './git-process.js';
import { isAbsolute, relative } from 'node:path';

const FILES = ['remote-auth.json', 'remote-auth.json.*', 'remote-auth-audit.log'];

/** Names of tracked sign-in files in `dataDir`. Empty without Git or outside a repository. */
export function trackedSignInFiles(dataDir) {
  const env = { ...process.env };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[name];
  try {
    return gitText(['-C', dataDir, 'ls-files', '-z', '--', ...FILES],
      { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).split('\0').filter(Boolean);
  } catch {
    return [];
  }
}

const quoted = (word) => /^[\w./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;

/** The warning for a person, or null when nothing is tracked. The command is for the project folder. */
export function trackedSignInWarning(projectRoot, dataDir) {
  const files = trackedSignInFiles(dataDir);
  if (!files.length) return null;
  const inside = relative(projectRoot, dataDir);
  const folder = inside && !inside.startsWith('..') && !isAbsolute(inside) ? inside : dataDir;
  return [
    'WARNING: Git tracks private sign-in files of this project. Anyone who can read the repository can read them.',
    '  1. Take them out of Git. In the project folder, run this and then commit. The files stay on this computer:',
    `       git -C ${quoted(folder)} rm --cached -- ${files.map(quoted).join(' ')}`,
    '  2. The old content stays in the Git history: names and browsers of your phones, and from an older Compose also',
    '     a secret. This version never uses that secret. An older Compose that still runs with this project does: stop it',
    '     and start this version. To be free of the old phones as well, end them all and pair again:',
    '       compose remote revoke-all --yes',
    '       compose remote pair',
    'Compose changed nothing in Git.',
  ].join('\n');
}
