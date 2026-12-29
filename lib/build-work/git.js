/** Git operations for a private build. Paths are repository-relative and NUL-delimited. */
import { existsSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { gitSync } from '../git-process.js';
import { maskSecrets } from '../mask-secrets.js';

const limit = 64 * 1024 * 1024;
const USUAL_LIMIT_MS = 120000;

/** A slow hook of the project gets more time with COMPOSE_GIT_LIMIT_MS, a number of milliseconds. */
const timeLimit = () => (Number(process.env.COMPOSE_GIT_LIMIT_MS) > 0 ? Number(process.env.COMPOSE_GIT_LIMIT_MS) : USUAL_LIMIT_MS);

// Git invoked from a project hook can otherwise redirect even a git -C to the caller's index.
export function gitEnvironment() {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_MERGE_AUTOEDIT: 'no', GIT_LITERAL_PATHSPECS: '1', GIT_NO_REPLACE_OBJECTS: '1' };
  for (const name of ['DIR', 'WORK_TREE', 'INDEX_FILE', 'COMMON_DIR', 'OBJECT_DIRECTORY', 'ALTERNATE_OBJECT_DIRECTORIES',
    'PREFIX', 'QUARANTINE_PATH', 'SHALLOW_FILE', 'GRAFT_FILE', 'REPLACE_REF_BASE', 'NAMESPACE']) delete env['GIT_' + name];
  return env;
}

// Do not trim output: a filename may end in whitespace.
export function git(cwd, args, { input, allow = [], timeout = timeLimit(), env = {}, projectAction } = {}) {
  const r = gitSync(args, { cwd, projectAction, env: { ...gitEnvironment(), ...env }, encoding: 'utf8', input, maxBuffer: limit, timeout });
  if (r.error?.code === 'ETIMEDOUT') {
    throw Object.assign(new Error('Git ' + args[0] + ' did not end within ' + timeout / 1000 + ' seconds, often because of a hook or a filter of the project. ' +
      'If it needs longer, set COMPOSE_GIT_LIMIT_MS to a higher number of milliseconds.'), { code: 'ETIMEDOUT', cause: r.error });
  }
  if (r.error) throw r.error;
  if (r.status !== 0) {
    if (allow.includes(r.status)) return null;
    const why = (r.stderr || r.stdout || r.signal || 'exit ' + r.status).trim().slice(-2500);
    throw new Error('Git ' + args[0] + ' failed. ' + maskSecrets(why)); // a hook prints what it likes
  }
  return r.stdout;
}

export const line = (cwd, ...args) => git(cwd, args).replace(/\n$/, '');
export const paths = (cwd, ...args) => git(cwd, args).split('\0').filter(Boolean);
export const head = cwd => line(cwd, 'rev-parse', '--verify', 'HEAD^{commit}');
export const tree = (cwd, commit = 'HEAD') => line(cwd, 'rev-parse', '--verify', commit + '^{tree}');
export const ancestor = (cwd, before, after) => git(cwd, ['merge-base', '--is-ancestor', before, after], { allow: [1] }) !== null;
export const filesBetween = (cwd, before, after) => paths(cwd, 'diff', '--no-renames', '--name-only', '-z', before, after, '--');

export function repository(path) {
  const cwd = realpathSync(path);
  let root, common, base;
  try {
    root = realpathSync(line(cwd, 'rev-parse', '--show-toplevel'));
    common = realpathSync(line(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'));
    base = head(cwd);
  } catch (error) {
    throw new Error('A build that writes code needs a Git project with an initial commit, and ' + cwd + ' has none. Set up Git there, commit the files the build starts from, then start again. ' +
      'Planning and filing work without Git. (' + error.message.trim() + ')', { cause: error });
  }
  const branch = git(cwd, ['symbolic-ref', '-q', 'HEAD'], { allow: [1] })?.trimEnd();
  if (!branch?.startsWith('refs/heads/')) throw new Error('Check out the intended branch before starting this build.');
  return { target: root, common, subdir: relative(root, cwd), base, targetBranch: branch };
}

// Recheck the user's actual worktree, even when a second worktree shares its object store.
export function targetTip(work) {
  const target = repository(work.target);
  if (target.target !== work.target || target.common !== work.common || target.targetBranch !== work.targetBranch) {
    throw new Error('The target repository or branch changed. Return to ' + work.targetBranch + ' before retrying.');
  }
  if (!ancestor(work.target, work.base, target.base)) throw new Error('The target history changed. Review the saved build before delivery.');
  return target.base;
}

// No automatic recovery of operations which may still own an index or an unfinished change.
export function checkOperation(cwd) {
  const gitDir = line(cwd, 'rev-parse', '--absolute-git-dir');
  const pending = ['index.lock', 'MERGE_HEAD', 'REVERT_HEAD', 'CHERRY_PICK_HEAD', 'rebase-apply', 'rebase-merge', 'sequencer',
    'BISECT_START'].find(name => existsSync(resolve(gitDir, name)));
  if (pending) throw new Error('Git has an unfinished operation in ' + cwd + ' (' + pending + '). Check it before retrying.');
  const conflicts = paths(cwd, 'diff', '--name-only', '--diff-filter=U', '-z');
  if (conflicts.length) throw new Error('Resolve the conflict in ' + conflicts.join(', ') + ' before retrying.');
}

export function checkPrivate(work) {
  const repo = repository(work.root);
  if (repo.target !== work.root || repo.common !== join(work.root, '.git') || repo.targetBranch !== 'refs/heads/' + work.branch ||
      !ancestor(work.root, work.base, repo.base)) throw new Error('Build folder, branch or base changed. Review the retained work.');
  checkOperation(work.root);
  if (line(work.root, 'stash', 'list', '-n', '1')) throw new Error('This build has a private stash. Inspect and restore it before retrying.');
  return repo.base;
}
