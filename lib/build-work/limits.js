/** The write limits of a private copy: around a command of the build, and around Git when it works in that copy. */
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { devinSwitchFile } from '../devin-switch.js';
import { ownPorts, runningFolder } from '../own-ports.js';
import { settingsFolder } from '../test-slot-setting.js';
import { proofFolder } from '../write-proof.js';

export function contains(root, path) {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && resolve(root, rel) === path);
}

/** Everything of the person that a build may read and not write. */
export const protectedRoots = work => [...new Set([work.project, work.target, work.common,
  ...work.inputs?.filter(input => input.external).map(input => dirname(input.external)) ?? [], ...work.linked ?? []])];

/** What the sandbox itself said when it could not start. Empty when the program ran. */
export const protectionProblem = stderr => /^(?:bwrap|sandbox-exec):.*/.exec(String(stderr ?? ''))?.[0].slice(0, 400) ?? '';

export const unavailable = (shown, detail = '') => Object.assign(new Error('Compose cannot protect the original project for “' + shown +
  '”, so it was not started. Use a Mac with sandbox-exec or a Linux runner with bubblewrap, then retry the saved build.' + (detail && ' ' + detail)), { code: 'BUILD_COMMAND_UNAVAILABLE' });

/** The person's own switch for Devin and its folder, by every name, so that no command of a build writes or replaces them. */
function switchPlaces(file) {
  const real = path => { try { return realpathSync(path); } catch { return path; } };
  const dir = dirname(file);
  return [...new Set([file, dir, real(dir), join(real(dir), basename(file)), real(file)])];
}

/** The folders above `paths`: moving one of them away would take the protected folder along. */
const above = paths => [...new Set(paths.flatMap(path => {
  const found = [];
  for (let at = dirname(path); at !== dirname(at); at = dirname(at)) found.push(at);
  return found;
}))];

// The list of paired devices with the hashes of their proofs (server/auth-state-file.js). A file of an older Compose, or a copy
// of one, can also hold the old signing secret, which that version still accepts. No command of a build needs either.
const PAIRING = '(deny file-read-data (regex #"/remote-auth\\.json(\\.[^/]*)?$"))';
const pairingFile = work => join(work.project, '.compose', 'data', 'remote-auth.json');

/** No connection to the running Compose, whatever name of this computer it is called by. Other ports stay open. */
const closedPorts = ports => ports.map(port => ' (deny network-outbound (remote ip "*:' + port + '"))').join('');

/** The program and arguments that run `argv` inside the limits of this copy. Throws where the machine has no sandbox. */
export function limited(work, argv, shown, platform = process.platform, switchFile = devinSwitchFile()) {
  const protectedDirs = [...protectedRoots(work), proofFolder(), runningFolder(), settingsFolder()];
  const copies = dirname(dirname(work.root));
  if (platform === 'darwin' && existsSync('/usr/bin/sandbox-exec')) {
    const dirs = [...protectedDirs, copies, work.root];
    const own = [...new Set([...switchPlaces(switchFile), ...above(dirs)])];
    const args = [...dirs.map((path, i) => 'P' + i + '=' + path), ...own.map((path, i) => 'S' + i + '=' + path)].flatMap(value => ['-D', value]);
    const inside = i => '(subpath (param "P' + i + '"))';
    const blocks = protectedDirs.map((_, i) => inside(i));
    blocks.push('(require-all ' + inside(dirs.length - 2) + ' (require-not ' + inside(dirs.length - 1) + '))');
    blocks.push(...own.map((_, i) => '(literal (param "S' + i + '"))'));
    const profile = '(version 1) (allow default) (deny file-write* ' + blocks.join(' ') + ') ' + PAIRING + closedPorts(ownPorts());
    return ['/usr/bin/sandbox-exec', [...args, '-p', profile, ...argv]];
  }
  if (platform === 'linux' && existsSync('/usr/bin/bwrap')) {
    const dirs = [...protectedDirs, copies].filter(path => existsSync(path)).sort((a, b) => a.length - b.length);
    const own = existsSync(work.root) ? ['--bind', work.root, work.root] : [];
    const hidden = existsSync(pairingFile(work)) ? ['--ro-bind', '/dev/null', pairingFile(work)] : [];
    return ['/usr/bin/bwrap', ['--die-with-parent', '--bind', '/', '/', '--dev-bind', '/dev', '/dev', '--proc', '/proc',
      ...dirs.flatMap(path => ['--ro-bind', path, path]), ...hidden, ...own, '--', ...argv]];
  }
  throw unavailable(shown);
}
