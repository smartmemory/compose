/** A build's private checkout is owned by one project receipt and an independent location marker. */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { hideInFailures } from '../mask-secrets.js';
import { scopedBuildWork } from '../build-identity.js';
import { checkEveryReplacement, replaceFile } from '../replace-file.js';
import { checkPrivate, repository } from './git.js';
import { contains } from './limits.js';

export { contains };

const folder = project => join(project, '.compose', 'data', 'build-work');
const identityKeys = ['version', 'id', 'project', 'code', 'mode', 'target', 'common', 'subdir', 'base', 'targetBranch', 'branch', 'createdAt'];
const identity = work => Object.fromEntries(identityKeys.map(key => [key, work[key]]));
const receipt = work => join(folder(work.project), checkedId(work.id) + '.json');
const text = value => JSON.stringify(value) + '\n';

// Compose writes into the copy from outside its write limits. A link that an agent left there would lead such a write to any
// file of the person, so a file named in the copy has to be in the copy.
checkEveryReplacement((path, place) => {
  const root = scopedBuildWork()?.root;
  if (!root || !contains(root, path) || contains(realpathSync(root), realpathSync(place))) return;
  throw Object.assign(new Error(path + ' was not written: a link in the build folder leads out of it'), { code: 'LEAVES_BUILD' });
});

function checkedId(id) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) throw new Error('Invalid build folder identifier.');
  return id;
}

function privateParent(id) {
  return join(realpathSync(homedir()), '.compose', 'builds', checkedId(id));
}

// Persist intent before touching a checkout. No path supplied by the agent chooses its destination.
export function reserveWork({ project, target = project, code, mode, buildId }) {
  const origin = realpathSync(project);
  const id = randomUUID();
  const parent = privateParent(id);
  const source = repository(target);
  if (contains(source.target, parent) || contains(origin, parent)) throw new Error('Use a project outside the private build directory.');
  const root = join(parent, 'repo');
  const work = {
    version: 1, id, project: origin, code, mode, buildId, ...source, branch: 'compose/' + id,
    root, cwd: join(root, source.subdir), createdAt: new Date().toISOString(), history: [],
  };
  mkdirSync(folder(origin), { recursive: true, mode: 0o700 });
  writeFileSync(join(folder(origin), '.gitignore'), '*\n');
  checkpoint(work, 'creating');
  mkdirSync(dirname(parent), { recursive: true, mode: 0o700 });
  if (realpathSync(dirname(parent)) !== dirname(parent)) throw new Error('The private build directory has moved.');
  mkdirSync(parent, { mode: 0o700 });
  writeFileSync(join(parent, 'owner.json'), text(identity(work)), { mode: 0o600, flag: 'wx' });
  return work;
}

export function activateWork(work) {
  assertOwned(work);
  if (checkPrivate(work) !== work.base || realpathSync(work.cwd) !== work.cwd) {
    throw new Error('The private checkout does not match the requested branch and folder.');
  }
  checkpoint(work, 'working');
  return work;
}

// Check both sides of the ownership link. A stale or edited receipt alone never authorizes removal.
export function assertMarker(work) {
  const parent = privateParent(work.id);
  const expected = join(parent, 'repo');
  if (work.version !== 1 || work.root !== expected || work.cwd !== join(expected, work.subdir) || !contains(expected, work.cwd) ||
      realpathSync(parent) !== parent ||
      readFileSync(join(parent, 'owner.json'), 'utf8') !== text(identity(work))) {
    throw new Error('Cannot verify the owner of the build folder. Keep it for manual recovery.');
  }
}

export function assertOwned(work) {
  assertMarker(work);
  if (realpathSync(work.root) !== work.root) throw new Error('The build folder was replaced. Keep it for manual recovery.');
}

export function checkpoint(work, phase, changes = {}) {
  const at = new Date().toISOString();
  const next = { ...work, ...changes, phase, updatedAt: at, history: [...work.history, {
    at, phase, ...(changes.reason ? { reason: changes.reason } : {}),
    ...(changes.delivery || changes.incoming || changes.seal ? { commit: (changes.delivery || changes.incoming || changes.seal).commit } : {}),
  }] };
  // A failure text can carry a password. The receipt lies in the project, so it hides it as the other records do.
  replaceFile(receipt(work), JSON.stringify(next, hideInFailures) + '\n', { flush: true, mode: 0o600 });
  Object.assign(work, next);
}

export function readWork(project, id) {
  const origin = realpathSync(project);
  const work = JSON.parse(readFileSync(receipt({ project: origin, id }), 'utf8'));
  if (work.id !== id || work.project !== origin || work.version !== 1 || work.root !== join(privateParent(id), 'repo')) {
    throw new Error('Build receipt does not belong to this project.');
  }
  return work;
}

export function listWork(project) {
  const path = folder(project);
  if (!existsSync(path)) return [];
  return readdirSync(path).filter(name => name.endsWith('.json')).map(name => {
    try { return readWork(project, name.slice(0, -5)); }
    catch (error) { return { phase: 'unreadable', reason: error.message, file: name }; }
  });
}
