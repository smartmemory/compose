/**
 * build-changes.js: which files of a project have uncommitted changes, and what a build says when it ends.
 *
 * Git answers alone. Who made a change is not asked here: a build works in a private copy (lib/build-work/), so what changed
 * in the copy is the build's, and what changed in the project is the person's.
 *
 * Earlier versions kept lists for that question in `.compose/data/build-start/` and `.compose/data/build-left/`. Nothing reads
 * or writes them any more. They stay where they are.
 */
import { gitText } from './git-process.js';
import { mergeTestWords } from './merge-test-words.js';
import { realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const GIT_OPTIONS = { encoding: 'utf8', timeout: 30_000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] };
const git = (cwd, args) => gitText(args, { cwd, ...GIT_OPTIONS });
const names = (text) => text.split('\0').filter(Boolean);
/** Files Compose and its engine keep for themselves. */
const OWN = /(^|\/)(\.stratum\/|\.compose\/(data|gsd|locks|inflight-followups|routing|codegraph|par)\/|\.compose\/([^/]+\.(jsonl|log)|(debug-state|prior_dirty_lenses|pre_coverage_tests|notify-state|version-cache)\.json)$)/;
const OWN_UNTRACKED = /(^|\/)(\.compose|\.stratum)\//;

/** The top folder of the repository, or null when `cwd` is in none. */
function topOf(cwd) {
  try { return git(cwd, ['rev-parse', '--show-toplevel']).trim() || null; } catch { return null; }
}

function headOf(cwd) {
  try { return git(cwd, ['rev-parse', '--verify', '-q', 'HEAD']).trim() || null; } catch { return null; }
}

/**
 * Every file with uncommitted changes, as a path from `cwd` (`../x` when it lies outside).
 * @returns {string[] | null} null when there is no repository, or git could not say (with a warning)
 */
export function uncommittedFiles(cwd) {
  const top = topOf(cwd);
  if (!top) return null;
  try {
    const diff = ['diff', '--name-only', '--no-renames', '-z'];
    const tracked = [...(headOf(top) ? names(git(top, [...diff, 'HEAD'])) : []), ...names(git(top, [...diff, '--cached']))];
    const added = names(git(top, ['ls-files', '--others', '--exclude-standard', '-z']));
    const files = [...tracked.filter((file) => !OWN.test(file)), ...added.filter((file) => !OWN_UNTRACKED.test(file))];
    const here = realpathSync(cwd);
    const root = realpathSync(top);
    // `relative` drops the end slash with which git marks a repository inside this one.
    return [...new Set(files)].map((file) => relative(here, join(root, file)).split(sep).join('/') + (file.endsWith('/') ? '/' : '')).sort();
  } catch (error) {
    console.warn(`[build] WARNING: the open changes of this project could not be listed, so they are not named: ${error.message}`);
    return null;
  }
}

/** Final status and audit writes follow the source commit. List only
 * outstanding records in this project. A shared file can also contain a
 * personal edit, so this list never gives permission to stage anything. */
export function uncommittedRecords(cwd, candidates, alreadyListed = []) {
  const top = topOf(cwd);
  if (!top) return [];
  const skip = new Set(alreadyListed);
  const paths = new Map();
  for (const file of candidates) {
    const here = relative(cwd, file).split(sep).join('/');
    if (!here || here === '..' || here.startsWith('../') || skip.has(here)) continue;
    paths.set(relative(top, join(realpathSync(cwd), here)).split(sep).join('/'), here);
  }
  if (!paths.size) return [];
  try {
    const rows = git(top, ['--literal-pathspecs', 'status', '--porcelain=v1', '-z',
      '--no-renames', '--untracked-files=all', '--', ...paths.keys()]);
    return names(rows).map(row => paths.get(row.slice(3))).filter(Boolean).sort();
  } catch {
    console.warn('[build] Could not check the final project records. Check git status before sharing the work.');
    return [];
  }
}

/** Files a commit of `cwd` can hold: not outside the folder, no repository inside it. */
export const committable = (files) => files.filter((file) => !file.startsWith('../') && !file.endsWith('/'));

const TEST_NOTES = {
  'not-run': 'No test ran in this build.',
  unconfirmed: 'The result of the tests in this build could not be confirmed.',
  failed: 'The last test run of this build had failures.',
};

/** What a person must know of a build that ended well: plain sentences, no paths. `before`: their own open changes. */
export function endNotes({ tests, testDecision, commit, before = [], refusal }) {
  const notes = [];
  const testNote = mergeTestWords(testDecision) ?? TEST_NOTES[tests];
  if (testNote) notes.push(testNote);
  if (!commit) notes.push('This build made no commit.');
  if (before.length) {
    notes.push(before.length === 1
      ? '1 file had changes before this build started and is not in its commit. If it belongs to this work, commit it yourself.'
      : `${before.length} files had changes before this build started and are not in its commit. If they belong to this work, commit them yourself.`);
  }
  if (refusal) notes.push(refusal);
  return notes;
}
