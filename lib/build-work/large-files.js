/**
 * Git LFS in a private build. Git itself keeps only a small pointer for a large file, the content lies in a store beside it. The copy
 * has a store of its own and no remote. So the contents the project has are put into the copy, and those a build made are put into
 * the project before the merge.
 */
import { createHash } from 'node:crypto';
import { chmodSync, closeSync, constants, copyFileSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { git, line, paths } from './git.js';
import { inLimits } from './git-settings.js';
import { WorkHeld } from './held.js';

const POINTERS = /^([0-9a-f]{40,64}) blob \d+\nversion https:\/\/git-lfs\.github\.com\/spec\/v1\n(?:ext-.*\n)*oid sha256:([0-9a-f]{64})\n/gm;
const POINTER_LIMIT = 1024;
const PAIRS_AT_ONCE = 200;
const COPY_LIMIT_MS = 1800000;
const lstat = path => lstatSync(path, { throwIfNoEntry: false });

// 1. What a revision needs, and where it lies

/** The large files of a revision: the name of the content and the file. `cwd` is the top folder of a checkout. */
function largeFiles(cwd, commit) {
  const small = paths(cwd, 'ls-tree', '-r', '-l', '-z', '--full-tree', commit).map(row => {
    const mark = row.indexOf('\t');
    const [, type, sha, size] = row.slice(0, mark).split(/ +/);
    return { type, sha, size: Number(size), file: row.slice(mark + 1) };
  }).filter(row => row.type === 'blob' && row.size > 0 && row.size <= POINTER_LIMIT);
  if (!small.length) return [];
  const rules = git(cwd, ['check-attr', '--stdin', '-z', 'filter'], { input: small.map(row => row.file + '\0').join('') }).split('\0');
  const marked = new Set(rules.filter((_, i) => i % 3 === 0 && rules[i + 2] === 'lfs'));
  const pointers = small.filter(row => marked.has(row.file));
  if (!pointers.length) return [];
  const text = git(cwd, ['cat-file', '--batch'], { input: pointers.map(row => row.sha + '\n').join('') });
  const contents = new Map([...text.matchAll(POINTERS)].map(([, sha, oid]) => [sha, oid]));
  return pointers.filter(row => contents.has(row.sha)).map(row => ({ file: row.file, oid: contents.get(row.sha) }));
}

const setting = (cwd, ...args) => git(cwd, ['config', ...args], { allow: [1, 128] })?.trim();
const storeOf = cwd => resolve(line(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
  setting(cwd, '--type=path', '--get', 'lfs.storage') || 'lfs', 'objects');
const placeOf = (store, oid) => join(store, oid.slice(0, 2), oid.slice(2, 4), oid);
const has = (store, oid) => Boolean(lstat(placeOf(store, oid))?.isFile());

/** The person works without the contents, or without some of them. Then Git LFS leaves the pointer in the file and does not fail. */
function chosenWithout(cwd, commit) {
  const filter = setting(cwd, '--get-regexp', '^filter\\.lfs\\.(smudge|process)$');
  return !filter || / --skip\b/.test(filter) || Boolean(setting(cwd, '--get', 'lfs.fetchexclude') ||
    setting(cwd, '--blob', commit + ':.lfsconfig', '--get', 'lfs.fetchexclude'));
}

const named = files => files.slice(0, 5).map(row => row.file).join(', ') + (files.length > 5 ? ' and ' + (files.length - 5) + ' more' : '');

// 2. From the project into the copy

const COPY = 'set -e; while [ $# -gt 0 ]; do mkdir -p "$(dirname "$2")"; cp ' + (process.platform === 'darwin' ? '-c' : '--reflink=auto') + ' "$1" "$2"; shift 2; done';

/** Before Git writes the files of this revision in the copy: at the start, and before the project is merged into it. */
export function bringLargeFiles(work, commit) {
  const files = largeFiles(work.target, commit);
  if (!files.length) return;
  const [from, to] = [storeOf(work.target), storeOf(work.root)];
  const wanted = files.filter(row => !has(to, row.oid));
  const missing = wanted.filter(row => !has(from, row.oid));
  if (missing.length) {
    const what = 'The content of ' + missing.length + ' large files (Git LFS) is not in your project: ' + named(missing) + '.';
    if (!chosenWithout(work.target, commit)) throw new WorkHeld(what + ' Run `git lfs pull` there and try again.', { hold: { kind: 'checks' } });
    console.warn('[build] WARNING: ' + what + ' This build has only the pointers, as your project does.');
  }
  const pairs = [...new Set(wanted.map(row => row.oid))].filter(oid => has(from, oid)).map(oid => [placeOf(from, oid), placeOf(to, oid)]);
  while (pairs.length) {
    inLimits(work, COPY, pairs.splice(0, PAIRS_AT_ONCE).flat(), { timeout: COPY_LIMIT_MS, failed: 'The large files (Git LFS) could not be copied to ' + work.root + '.' });
  }
}

// 3. From the copy into the project

/** Before the merge: every content the build stored, also of its earlier commits, so that a later push finds them. Adds, never replaces. */
export function giveLargeFiles(work, commit) {
  const [from, to] = [storeOf(work.root), storeOf(work.target)];
  for (const oid of contentsIn(from)) if (!has(to, oid)) addContent(placeOf(from, oid), placeOf(to, oid), oid);
  const missing = largeFiles(work.root, commit).filter(row => !has(to, row.oid));
  if (!missing.length || chosenWithout(work.target, commit)) return;
  throw new WorkHeld('The content of ' + named(missing) + ' (Git LFS) is neither in this build nor in your project, so Git could not write these files. Nothing was merged. ' +
    'Put the content into ' + work.root + ' or run `git lfs pull` in your project, then merge again.', { hold: { kind: 'checks' } });
}

function contentsIn(store) {
  const inside = folder => (lstat(folder)?.isDirectory() ? readdirSync(folder) : []);
  return inside(store).flatMap(a => inside(join(store, a)).flatMap(b => inside(join(store, a, b))))
    .filter(oid => /^[0-9a-f]{64}$/.test(oid) && has(store, oid));
}

// The build can write in its store. A content goes into the project only when it is what its name says.
function addContent(from, to, oid) {
  const next = join(dirname(to), '.compose-' + oid);
  mkdirSync(dirname(to), { recursive: true });
  try {
    copyFileSync(from, next, constants.COPYFILE_FICLONE);
    if (sha256(next) !== oid) return console.warn('[build] WARNING: a large file (Git LFS) in the store of the build is damaged and was left out: ' + from);
    chmodSync(next, 0o644);
    renameSync(next, to);
  } finally { rmSync(next, { force: true }); }
}

function sha256(file) {
  const hash = createHash('sha256');
  const part = Buffer.allocUnsafe(1024 * 1024);
  const fd = openSync(file, 'r');
  try { for (let n; (n = readSync(fd, part)) > 0;) hash.update(part.subarray(0, n)); } finally { closeSync(fd); }
  return hash.digest('hex');
}
