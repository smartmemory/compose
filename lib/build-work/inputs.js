/**
 * The documents a build starts from. What the person has not committed yet is lent to the copy: it is taken out again before the work
 * is saved, unless the build itself changed or committed it. Then it is a part of the result, and the person is told.
 */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { keepText } from './drafts.js';
import { filesBetween, git, head, paths } from './git.js';
import { WorkHeld } from './held.js';
import { checkpoint, contains } from './record.js';
import { pendingFiles } from './seal.js';

export const digest = data => createHash('sha256').update(data).digest('hex');

// 1. One document

// Resolve existing parents as well as the final file. Never seed through a repository symlink.
export function regularPath(root, file) {
  const dest = resolve(root, file);
  if (isAbsolute(file) || !contains(root, dest) || dest === root) throw new Error('Input outside the build folder. ' + file);
  for (let p = dest; p !== root; p = dirname(p)) {
    if (lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Build input has a symlink. ' + file);
  }
  return dest;
}

/** The fingerprint of a document, null when it is gone, 'other' when a link or a folder stands in its place. */
export function contentOf(root, file) {
  try {
    const path = regularPath(root, file);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info) return null;
    return info.isFile() ? digest(readFileSync(path)) : 'other';
  } catch (error) {
    if (error.code === 'ENOTDIR') return null;
    if (error.code) throw error;
    return 'other';
  }
}

const inProject = (work, row) => (row.external ? contentOf(dirname(row.external), basename(row.external)) : contentOf(work.target, row.file));

// Seed a specific saved file, recording whether the working input differs from the committed copy.
export function seed(work, source) {
  const file = typeof source === 'string' ? relative(work.target, resolve(source)) : source.file;
  const external = typeof source === 'string' ? null : source.path;
  const path = external ? regularPath(dirname(external), basename(external)) : regularPath(work.target, file);
  if (external && (realpathSync(path) !== path || !path.endsWith('.md'))) throw new Error('Check the external document ' + path);
  if (/^\.env(?:\.|$)/.test(basename(file))) throw new Error('Supply local settings explicitly outside the build input list.');
  const data = readFileSync(path);
  const dest = regularPath(work.root, file);
  const original = existsSync(dest) ? digest(readFileSync(dest)) : null;
  const hash = digest(data);
  if (hash !== original) {
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, data);
  }
  return { file, hash, original, ...(external && { external }) };
}

// 2. What became of the lent documents in the copy

const openFiles = root => {
  const { staged, unstaged } = pendingFiles(root);
  return { staged: new Set(staged), unstaged: new Set(unstaged), has: file => staged.includes(file) || unstaged.includes(file) };
};

/** lent: still the person's text and not committed. taken: the build changed or committed it. hidden: changed, but Git ignores it. */
function statesOf(work) {
  const rows = (work.inputs ?? []).filter(row => row.hash !== row.original); // a committed text is ordinary code
  if (!rows.length) return [];
  const { root } = work;
  const open = openFiles(root);
  const committed = new Set(filesBetween(root, work.start ?? work.base, head(root)));
  return rows.map(({ file, hash }) => {
    if (committed.has(file)) return { file, state: 'taken' };
    const now = contentOf(root, file);
    if (!open.has(file)) return { file, state: now && now !== hash && !paths(root, 'ls-files', '-z', '--', file).length ? 'hidden' : 'same' };
    const twoVersions = open.staged.has(file) && open.unstaged.has(file);
    return { file, state: now === hash && !twoVersions ? 'lent' : 'taken', staged: open.staged.has(file) };
  });
}

/** Documents in the copy that are nobody's work: the text is the one the person lent. */
export const lentFiles = work => statesOf(work).filter(row => row.state === 'lent').map(row => row.file);

/** Take the lent documents out of the copy before the work is saved. The person's own file is never touched here. */
export function releaseInputs(work) {
  const { root } = work;
  const states = statesOf(work);
  if (!states.length) return;
  const files = state => states.filter(row => row.state === state).map(row => row.file);
  const [lent, taken] = [files('lent'), files('taken')];
  // 1. Say first what goes, so that a run that goes on can put it back.
  const news = taken.filter(file => !work.inputsTaken?.includes(file));
  checkpoint(work, work.phase, { released: [...new Set([...work.released ?? [], ...lent])], inputsTaken: taken });
  // 2. Back to the committed state, or gone when there is none.
  const staged = states.filter(row => row.state === 'lent' && row.staged).map(row => row.file);
  if (staged.length) git(root, ['restore', '--staged', '--', ...staged]);
  const known = new Set(lent.length ? paths(root, 'ls-files', '-z', '--', ...lent) : []);
  if (known.size) git(root, ['restore', '--worktree', '--', ...known]);
  for (const file of lent) if (!known.has(file)) rmSync(regularPath(root, file));
  // 3. Nothing the build wrote goes without a word.
  if (news.length) console.log('[build] This build also changed ' + news.join(', ') + ', which you had not committed. Its version is part of the result.');
  for (const file of files('hidden')) {
    const kept = contentOf(root, file) === 'other' ? null : keepText(work, file, readFileSync(regularPath(root, file)));
    if (kept) console.log('[build] This build also changed ' + file + '. Git ignores that file, so the change is not merged. It is kept in ' + kept + '.');
  }
}

/** Agents go on in this copy, so they get the documents again, as the project has them now. */
export function returnInputs(work) {
  if (!work.released?.length) return;
  const open = openFiles(work.root);
  const inputs = (work.inputs ?? []).flatMap(row => {
    if (!work.released.includes(row.file) || open.has(row.file)) return [row];
    const now = inProject(work, row);
    if (now === null || now === 'other') {
      console.warn('[build] ' + row.file + ' is no longer in the project. This build goes on without it.');
      return [];
    }
    if (now !== row.hash) console.warn('[build] ' + row.file + ' changed since this build began. It goes on with the new text.');
    return [seed(work, row.external ? { path: row.external, file: row.file } : join(work.target, row.file))];
  });
  checkpoint(work, work.phase, { inputs, released: [] });
}

// 3. What became of them in the project

/** The build read a draft that you changed since. It says so once, and a person who then asks for the merge again has decided. */
export function checkInputs(work) {
  const changed = (work.inputs ?? []).flatMap(row => {
    const now = inProject(work, row) ?? 'gone';
    return now === row.hash ? [] : [{ file: row.file, now }];
  });
  if (!changed.length || JSON.stringify(changed) === JSON.stringify(work.inputsAccepted)) return;
  const both = changed.some(row => work.inputsTaken?.includes(row.file));
  throw new WorkHeld('The saved input changed during the build: ' + changed.map(row => row.file).join(', ') +
    '. The build used the earlier text. Merge again to take its result as it is' + (both ? ' (your own text is then kept beside it)' : '') +
    ', or start the build again with the new text.', { inputsChanged: changed });
}
