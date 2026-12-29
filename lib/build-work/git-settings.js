/**
 * The Git settings and hooks of a private copy come from the project: before an agent starts, and again when a person asks for the
 * merge once more. A build can write in the .git folder of its copy, so they are kept beside the copy, where it cannot write, and
 * put back before Git runs there again.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync,
  renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { git, line, paths } from './git.js';
import { contains, limited } from './limits.js';
import { foldPath } from './project-files.js';

const settings = /^(?:user\.|filter\.|lfs\.fetch(?:ex|in)clude$|diff\.|merge\.[^.]+\.driver$|gpg\.|commit\.gpgsign$|core\.(?:autocrlf|filemode|eol|safecrlf|ignorecase|precomposeunicode|symlinks|protecthfs|protectntfs|attributesfile|whitespace|checkstat)$)/i;
const lstat = path => lstatSync(path, { throwIfNoEntry: false });

/** Where the settings of a copy are kept. Its parent folder is closed to every agent and command of the build. */
export const settingsFolder = work => join(dirname(work.root), 'git-settings');
const keptHooks = work => join(settingsFolder(work), 'hooks');
const keptConfig = work => join(settingsFolder(work), 'config');

// 1. Take them from the project

/** Run before the first checkout: the settings, the private ignore rules and the hooks. Never HTTP headers or remotes. */
export function carryPolicy(work) {
  const { root, target } = work;
  mkdirSync(keptHooks(work), { recursive: true, mode: 0o700 });
  cpSync(join(root, '.git/config'), keptConfig(work)); // from here on the copy's own file counts for nothing
  setIn(work, keptConfig(work), 'push.default', 'nothing');
  setIn(work, keptConfig(work), 'lfs.storage', 'lfs'); // a store shared by many projects is closed to a build
  for (const name of ['info/exclude', 'info/attributes']) carryRules(root, target, name);
  take(work, settingsFolder(work));
  putBack(work, [[keptConfig(work), join(root, '.git/config')]]);
  restoreHooks(work);
}

/** The person asks again, perhaps after repairing the hook or the setting that stopped the build. So the ones of the project count as they are now. */
export function renewPolicy(work) {
  if (!existsSync(keptConfig(work))) return;
  const next = join(settingsFolder(work), 'next');
  rmSync(next, { recursive: true, force: true });
  mkdirSync(join(next, 'hooks'), { recursive: true, mode: 0o700 });
  cpSync(keptConfig(work), join(next, 'config'));
  const names = git(work.target, ['config', '--file', join(next, 'config'), '--list', '--name-only', '-z']).split('\0');
  for (const name of new Set(names.filter(key => settings.test(key)))) git(work.target, ['config', '--file', join(next, 'config'), '--unset-all', name]);
  take(work, next);
  const before = hookFiles(keptHooks(work));
  rmSync(keptHooks(work), { recursive: true, force: true });
  renameSync(join(next, 'hooks'), keptHooks(work));
  renameSync(join(next, 'config'), keptConfig(work));
  const gone = before.filter(file => !lstat(join(keptHooks(work), file)));
  putBack(work, [[keptConfig(work), join(work.root, '.git/config')]], gone.map(file => join(work.root, file)));
  restoreHooks(work);
}

/** Into `folder`: what the project has now. */
function take(work, folder) {
  carrySettings(work, join(folder, 'config'));
  setIn(work, join(folder, 'config'), 'core.hooksPath', carryHooks(work, join(folder, 'hooks')));
}

const setIn = (work, config, ...change) => git(work.target, ['config', '--file', config, ...change]);

// The effective local and worktree settings, the included files too.
function carrySettings(work, config) {
  const entries = git(work.target, ['config', '--show-scope', '--includes', '--list', '-z']).split('\0');
  const seen = new Set();
  for (let i = 0; i + 1 < entries.length; i += 2) {
    if (!['local', 'worktree'].includes(entries[i])) continue;
    const row = entries[i + 1];
    const mark = row.indexOf('\n');
    const key = mark < 0 ? row : row.slice(0, mark);
    if (!settings.test(key)) continue;
    setIn(work, config, seen.has(key) ? '--add' : '--replace-all', key, mark < 0 ? 'true' : row.slice(mark + 1));
    seen.add(key);
  }
}

function carryRules(root, target, name) {
  const from = line(target, 'rev-parse', '--path-format=absolute', '--git-path', name);
  if (!existsSync(from)) return;
  const to = join(root, '.git', name);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, readFileSync(from));
}

/** The hook folder for the copy. One that belongs to the project gets a twin at the same place in the copy, so that a hook that looks
 * around itself finds the copy. One outside of the project, shared by many projects, is used where it is. */
function carryHooks(work, into) {
  const { root, target } = work;
  const common = realpathSync(work.common ?? line(target, 'rev-parse', '--path-format=absolute', '--git-common-dir'));
  const from = realPlace(line(target, 'rev-parse', '--path-format=absolute', '--git-path', 'hooks'));
  const main = basename(common) === '.git' ? dirname(common) : target;
  const place = contains(common, from) ? join('.git', relative(common, from))
    : contains(target, from) ? relative(target, from) : contains(main, from) ? relative(main, from) : null;
  if (place === null) return from;
  if (place === '') return root; // hooks between the project's own files: the committed ones are in the copy
  const committed = new Set(paths(target, 'ls-tree', '-r', '--name-only', '-z', '--full-tree', work.base, '--'));
  const files = hookFiles(from).filter(file => !committed.has(join(place, file)));
  for (const file of files) copyHook(work, { from: join(from, file), to: join(into, place, file), committed, bases: [target, main] });
  const fresh = files.map(file => join(place, file)).filter(file => into === keptHooks(work) || !lstat(join(keptHooks(work), file)));
  if (fresh.length && !contains(common, from)) hideHooks(work, fresh);
  return join(root, place);
}

const realPlace = path => existsSync(path) ? realpathSync(path) : join(existsSync(dirname(path)) ? realpathSync(dirname(path)) : dirname(path), basename(path));

function hookFiles(folder, inner = '') {
  if (!lstat(join(folder, inner))?.isDirectory()) return [];
  return readdirSync(join(folder, inner)).flatMap(name => {
    const file = join(inner, name);
    if (name === 'node_modules' || name.endsWith('.sample') || /^\.env(?:\.|$)/.test(name)) return [];
    return lstat(join(folder, file)).isDirectory() ? hookFiles(folder, file) : [file];
  });
}

// A hook is often a link to a script of the project. Then it has to lead to the script in the copy, or be that script.
function copyHook(work, { from, to, committed, bases }) {
  mkdirSync(dirname(to), { recursive: true });
  if (!lstat(from).isSymbolicLink()) return cpSync(from, to);
  if (!existsSync(from)) return console.warn('[build] WARNING: the hook ' + from + ' leads to a file that is missing, so the build does not run it.');
  const script = realpathSync(from);
  const base = bases.find(path => contains(path, script));
  if (base && committed.has(relative(base, script))) return symlinkSync(join(work.root, relative(base, script)), to);
  if (!base) return symlinkSync(script, to);
  cpSync(script, to);
  chmodSync(to, lstat(script).mode & 0o777);
}

// The hooks a tool installed in the working folder are not in Git. In the copy they are not work of the build.
function hideHooks(work, files) {
  const rules = files.map(file => '/' + file.replace(/[\\*?[\]!# ]/g, '\\$&'));
  const HIDE = 'set -e; mkdir -p "$1"; printf "\\n%s\\n" "$2" >> "$1/exclude"';
  inLimits(work, HIDE, [join(work.root, '.git/info'), rules.join('\n')]);
}

// 2. Put them back

/** Before Git runs in the copy. Nothing that a build wrote into the settings or hooks there is ever used. */
export function restorePolicy(work) {
  const own = join(work.root, '.git');
  const info = lstat(own);
  if (!info) return; // the copy is only being made, or it is gone: Git says so itself
  if (!info.isDirectory() || existsSync(join(own, 'commondir'))) {
    throw new Error('The Git folder of the build in ' + work.root + ' was replaced. Compose does not use it. Review the saved files there.');
  }
  const kept = keptConfig(work);
  if (!existsSync(kept)) return;
  if (!same(kept, join(own, 'config'))) {
    console.warn('[build] WARNING: the Git settings in ' + work.root + ' were changed during the build. Compose put back the ones of the project.');
    putBack(work, [[kept, join(own, 'config')]]);
  }
  restoreHooks(work);
}

function same(kept, now) {
  const [a, b] = [lstat(kept), lstat(now)];
  if (!b || a.isSymbolicLink() !== b.isSymbolicLink()) return false;
  if (a.isSymbolicLink()) return readlinkSync(kept) === readlinkSync(now);
  return b.isFile() && (a.mode & 0o111) === (b.mode & 0o111) && a.size === b.size && readFileSync(kept).equals(readFileSync(now));
}

function restoreHooks(work) {
  const kept = keptHooks(work);
  const changed = hookFiles(kept).filter(file => !same(join(kept, file), join(work.root, file)));
  // A hook that the build itself put into the Git folder is not a hook of the project.
  const added = hookFiles(join(work.root, '.git/hooks')).map(file => join('.git/hooks', file)).filter(file => !lstat(join(kept, file)));
  if (added.length) console.warn('[build] WARNING: ' + added.join(', ') + ' was added during the build in ' + work.root + '. Compose took it away: it is not a hook of the project.');
  if (changed.length || added.length) putBack(work, changed.map(file => [join(kept, file), join(work.root, file)]), added.map(file => join(work.root, file)));
}

// Written from inside the limits: a link that the build laid in its .git folder can lead out of the copy, and nothing follows it out.
const PUT = 'set -e; while [ $# -gt 0 ]; do rm -rf "$2"; if [ -n "$1" ]; then d=$(dirname "$2"); [ ! -L "$d" ] || rm "$d"; mkdir -p "$d"; cp -Pp "$1" "$2"; fi; shift 2; done';
function putBack(work, pairs, gone = []) {
  inLimits(work, PUT, [...pairs, ...gone.map(path => ['', path])].flat());
}

export function inLimits(work, script, args, { timeout = 60000, failed = 'The Git settings of the build in ' + work.root + ' could not be put back.' } = {}) {
  const [file, all] = limited(work, ['/bin/sh', '-c', script, 'sh', ...args], 'preparing the Git folder');
  const { status, stderr, error } = spawnSync(file, all, { encoding: 'utf8', timeout });
  if (status !== 0) throw new Error(failed + ' ' + (error?.message ?? stderr.trim().slice(-400)));
}

// Git 2.54 githooks(5). A hook directory can be the project root or an
// ordinary scripts folder. Other files there are not hook entry points.
const entryPoints = [
  'applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit', 'prepare-commit-msg',
  'commit-msg', 'post-commit', 'pre-rebase', 'post-checkout', 'post-merge', 'pre-push', 'pre-receive', 'update',
  'proc-receive', 'post-receive', 'post-update', 'reference-transaction', 'push-to-checkout', 'pre-auto-gc',
  'post-rewrite', 'sendemail-validate', 'fsmonitor-watchman', 'p4-changelist', 'p4-prepare-changelist',
  'p4-post-changelist', 'p4-pre-submit', 'post-index-change',
];

function changedHook(target, files) {
  const changed = new Set(files.map(foldPath));
  const touched = path => contains(target, path) && changed.has(foldPath(relative(target, path)));
  // --path-format=absolute follows the last link before returning the name.
  const path = resolve(target, line(target, 'rev-parse', '--git-path', 'hooks'));
  if (touched(path)) return path; // a tracked folder link may point somewhere new
  const real = realPlace(path);
  // Husky installs wrappers in "_", and keeps the actual hooks one level up.
  for (const folder of basename(real) === '_' ? [real, dirname(real)] : [real]) {
    const directory = lstat(folder)?.isDirectory();
    for (const name of entryPoints) {
      const entry = join(folder, name);
      if (touched(entry)) return folder; // includes deletion of a hook
      if (directory && lstat(entry)?.isSymbolicLink()) {
        const source = realPlace(resolve(folder, readlinkSync(entry)));
        if (touched(source)) return source;
      }
    }
  }
  return null;
}

/** A verified delivery may have changed the hooks a person's next Git command uses.
 * Ask after the merge so newly delivered directories and links also resolve. */
export function noteHookChanges(target, files) {
  try {
    const changed = changedHook(target, files);
    if (!changed) return;
    const place = relative(target, changed);
    console.warn('[build] This delivery may have changed Git hooks at ' + (place ? JSON.stringify(place) : 'the project folder') +
      '. Your own Git commands may run them. Review these changes first.');
  } catch {
    // A warning must never turn an already recorded merge into a failed delivery.
    console.warn('[build] The delivery is recorded. Compose could not locate your Git hook folder. Review the changes before running Git.');
  }
}
