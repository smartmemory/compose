/**
 * Take back a fast-forward that a crash cut in half. Everything is looked at before anything is changed, and a file is put back
 * only when its bytes prove that this merge wrote them. One doubtful file keeps the whole project as it is.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readlinkSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gitSync } from '../git-process.js';
import { filesBetween, git, gitEnvironment, head, line, paths } from './git.js';
import { WorkHeld } from './held.js';

const QUIET_MS = 10000;

// 1. The lock that a dead Git left behind

/** Only an empty lock, made after this merge began and opened by nobody, is known to have lost its owner. */
export function dropDeadLock(work) {
  const lock = join(line(work.target, 'rev-parse', '--absolute-git-dir'), 'index.lock');
  const info = statSync(lock, { throwIfNoEntry: false });
  if (!info || info.size) return false;
  const began = work.history.findLast(row => row.phase === 'delivering')?.at;
  if (!began || info.mtimeMs < Date.parse(began) - 1000 || Date.now() - info.mtimeMs < QUIET_MS) return false;
  const users = spawnSync('lsof', ['-t', '--', lock], { encoding: 'utf8', timeout: 10000 });
  if (users.error || users.status !== 1 || users.stdout.trim()) return false;
  rmSync(lock);
  console.warn('[build] Removed an empty Git lock left by an interrupted merge in ' + work.target + '.');
  return true;
}

// 2. What a file is now, compared with both revisions

function entries(root, commit, files) {
  const rows = new Map();
  for (let i = 0; i < files.length; i += 200) {
    for (const row of paths(root, 'ls-tree', '-z', commit, '--', ...files.slice(i, i + 200))) {
      const [info, file] = [row.slice(0, row.indexOf('\t')), row.slice(row.indexOf('\t') + 1)];
      const [mode, , id] = info.split(' ');
      rows.set(file, mode + ' ' + id);
    }
  }
  return rows;
}

function onDisk(root, file) {
  const path = join(root, file);
  let info;
  try { info = lstatSync(path); } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
    throw error;
  }
  if (info.isDirectory()) return null;
  if (info.isSymbolicLink()) return '120000 ' + git(root, ['hash-object', '--stdin'], { input: readlinkSync(path) }).trim();
  if (!info.isFile()) return 'other';
  return (info.mode & 0o111 ? '100755 ' : '100644 ') + line(root, 'hash-object', '--', file);
}

// Git unlinks a file before it writes the new one, so at most one file can be missing or cut short.
function halfWritten(work, file, after) {
  const path = join(work.target, file);
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return true;
  if (!info.isFile() || !after) return false;
  const full = gitSync(['cat-file', '--filters', work.incoming.commit + ':' + file],
    { cwd: work.target, env: gitEnvironment(), maxBuffer: 256 * 1024 * 1024 });
  if (full.status !== 0) return false;
  const now = readFileSync(path);
  return now.length < full.stdout.length && full.stdout.subarray(0, now.length).equals(now);
}

function survey(work, files) {
  const { target, incoming } = work;
  const before = entries(target, incoming.previous, files);
  const after = entries(target, incoming.commit, files);
  const staged = new Map(paths(target, 'ls-files', '-s', '-z').map(row => {
    const mark = row.indexOf('\t');
    const [mode, id] = row.slice(0, mark).split(' ');
    return [row.slice(mark + 1), mode + ' ' + id];
  }));
  const result = { written: [], cut: [], unknown: [] };
  for (const file of files) {
    const [old, next] = [before.get(file) ?? null, after.get(file) ?? null];
    const [here, index] = [onDisk(target, file), staged.get(file) ?? null];
    if (index !== old && index !== next) result.unknown.push(file);
    else if (here === old && index === old) continue;
    else if (here === old || here === next) result.written.push(file);
    else if (halfWritten(work, file, next)) result.cut.push(file);
    else result.unknown.push(file);
  }
  return { ...result, before };
}

// 3. Put the project back

function putBack(target, files, before) {
  const added = files.filter(file => !before.has(file));
  const known = files.filter(file => before.has(file));
  for (const file of added) {
    git(target, ['update-index', '--force-remove', '--', file]);
    rmSync(join(target, file), { force: true });
    for (let folder = dirname(join(target, file)); folder !== target; folder = dirname(folder)) {
      try { rmdirSync(folder); } catch { break; } // not empty, or gone already
    }
  }
  for (let i = 0; i < known.length; i += 200) {
    git(target, ['restore', '--source=HEAD', '--staged', '--worktree', '--', ...known.slice(i, i + 200)]);
  }
}

/** Called under the delivery lock, with HEAD still before the merge. Returns how many files were put back. */
export function takeBackMerge(work, lockDropped = false) {
  const { target, incoming } = work;
  if (head(target) !== incoming.previous) return 0;
  const files = filesBetween(target, incoming.previous, incoming.commit);
  const { written, cut, unknown, before } = survey(work, files);
  // A single missing or shorter file without any other trace of the merge is a person's own edit.
  if (!written.length && !(cut.length && lockDropped)) return 0;
  if (unknown.length || cut.length > 1) {
    throw new WorkHeld('The merge into ' + target + ' was interrupted, and ' + [...unknown, ...cut].slice(0, 8).join(', ') +
      ' changed since. Compose changed nothing. Compare the files with ' + (existsSync(work.root) ? work.root : incoming.commit) +
      ', keep what you need, restore the last commit of these files and retry.');
  }
  putBack(target, [...written, ...cut], before);
  console.warn('[build] An interrupted merge was taken back in ' + target + '. ' + (written.length + cut.length) + ' files are as they were.');
  return written.length + cut.length;
}
