/** A person's text that stands where the merge writes its new version. It is moved to a safe place in the project, never overwritten. */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { git, paths } from './git.js';
import { contentOf, digest, regularPath } from './inputs.js';
import { checkpoint } from './record.js';
import { pendingFiles } from './seal.js';

const PLACE = join('.compose', 'data', 'drafts');

function freePlace(work, file) {
  const root = join(work.project, PLACE);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  writeFileSync(join(root, '.gitignore'), '*\n');
  let path = join(root, work.id, file);
  while (existsSync(path)) path += '.earlier';
  mkdirSync(dirname(path), { recursive: true });
  return path;
}

export function keepText(work, file, data) {
  const path = freePlace(work, file);
  writeFileSync(path, data, { flag: 'wx' });
  return relative(work.project, path);
}

/** The files in the way that may be moved: documents this build changed, with the text it read or the change the person accepted. */
export function draftsInTheWay(work, files) {
  const { staged, unstaged } = pendingFiles(work.target);
  return files.filter(file => {
    const row = work.inputs?.find(input => input.file === file && !input.external);
    if (!row || !work.inputsTaken?.includes(file) || (staged.includes(file) && unstaged.includes(file))) return false;
    const now = contentOf(work.target, file);
    return now === row.hash || work.inputsAccepted?.some(change => change.file === file && change.now === now);
  });
}

/** The journal names every text before it moves, so that a crash at any point can put it back. */
export function moveDrafts(work, files) {
  if (!files.length) return;
  const { target, incoming } = work;
  const { staged } = pendingFiles(target);
  const known = new Set(paths(target, 'ls-tree', '-z', '--name-only', 'HEAD', '--', ...files));
  const aside = files.map(file => ({ file, kept: freePlace(work, file), hash: contentOf(target, file), staged: staged.includes(file) }));
  checkpoint(work, 'delivering', { incoming: { ...incoming, aside } });
  for (const { file, kept, hash, staged: wasStaged } of aside) {
    if (wasStaged) git(target, ['restore', '--staged', '--', file]);
    renameSync(regularPath(target, file), kept);
    if (digest(readFileSync(kept)) !== hash) throw new Error('You changed ' + file + ' just now, so nothing was merged. Retry when you are done with it.');
    if (known.has(file)) git(target, ['restore', '--worktree', '--', file]);
  }
}

/** Which of them still stand where they were. Such a file is not a trace of the merge. */
export const notMoved = work => new Set((work.incoming?.aside ?? []).filter(row => !existsSync(row.kept)).map(row => row.file));

/** The merge did not happen: every text goes back where it was. */
export function returnDrafts(work) {
  const { target, incoming } = work;
  if (!incoming?.aside) return;
  const { staged, unstaged } = pendingFiles(target);
  const open = new Set([...staged, ...unstaged]);
  for (const { file, kept, staged: wasStaged } of incoming.aside) {
    const path = regularPath(target, file);
    if (existsSync(kept)) {
      if (open.has(file) && existsSync(path)) {
        console.warn('[build] WARNING: ' + file + ' has a newer text in the project. Your earlier one is kept in ' + relative(work.project, kept) + '.');
        continue;
      }
      mkdirSync(dirname(path), { recursive: true });
      renameSync(kept, path);
    }
    if (wasStaged && existsSync(path)) git(target, ['add', '--', file]);
  }
}

/** The merge happened. Only a text that says something else than the merged version is worth keeping. */
export function keptDrafts(work, incoming) {
  return (incoming.aside ?? []).filter(row => {
    if (!existsSync(row.kept)) return false;
    if (contentOf(work.target, row.file) !== row.hash) return true;
    rmSync(row.kept);
    return false;
  }).map(({ file, kept }) => ({ file, kept: relative(work.project, kept) }));
}

/** What the person should know about their own documents after the merge. */
export function documentNotes(work) {
  const kept = new Map((work.draftsKept ?? []).map(row => [row.file, row.kept]));
  return (work.inputsTaken ?? []).map(file => 'This build also changed ' + file + ', which you had not committed.' +
    (kept.has(file) ? ' The project now has its version. Your own text is kept in ' + kept.get(file) + '.' : ' Its version is part of the result.'));
}
