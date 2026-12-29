/** Merge the current project into private work. Only changelogs to which both sides just added are merged by their entries. */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { uploadFrom } from '../git-process.js';
import { mergeChangelog } from './changelog.js';
import { ancestor, git, head, line, paths } from './git.js';
import { WorkHeld } from './held.js';
import { digest } from './inputs.js';
import { bringLargeFiles } from './large-files.js';
import { requireClean } from './seal.js';

export function importCommit(into, from, commit, ref) {
  git(into, ['fetch', '--no-write-fetch-head', '--no-auto-maintenance', '--no-tags', '--no-recurse-submodules',
    ...uploadFrom(from), '--', from, ref ? commit + ':' + ref : commit]);
}

/** Transfer a sealed commit by ID, without publishing a ref or modifying the receiving worktree. */
export function receiveCommit({ target, root, base }, commit) {
  // An interrupted transfer may have the commit but only some of its files.
  // Limit the walk to objects introduced since the known project base.
  const complete = () => {
    const objects = git(target, ['rev-list', '--objects', '--no-object-names', '--missing=print', commit, '^' + base, '--'],
      { allow: [1, 128] });
    return objects !== null && !/^\?/m.test(objects);
  };
  const present = complete();
  if (!present) importCommit(target, root, commit);
  if (line(target, 'rev-parse', '--verify', commit + '^{commit}') !== commit || (!present && !complete())) {
    throw new Error('Could not verify the received revision. Nothing was merged.');
  }
}

// The three index stages are the common base, this build and the target, respectively.
function combineLog(root, file) {
  if (!lstatSync(join(root, file)).isFile()) return false;
  const stages = paths(root, 'ls-files', '-u', '-z', '--', file);
  if (stages.length !== 3 || !stages.every(row => row.startsWith('100644 '))) return false;
  const [base, ours, theirs] = [1, 2, 3].map(stage => git(root, ['show', ':' + stage + ':' + file]));
  if ([base, ours, theirs].some(text => /[\u0000\ufffd]/.test(text))) return false;
  const merged = mergeChangelog(base, ours, theirs);
  if (merged === null) return false;
  writeFileSync(join(root, file), merged);
  git(root, ['add', '--', file]);
  return true;
}

// What an untouched clash looks like. A person who began to resolve it changes the index or one of the files.
function clashState(root, files) {
  const hash = createHash('sha256').update(git(root, ['ls-files', '-s', '-z']));
  for (const file of files) hash.update(existsSync(join(root, file)) ? readFileSync(join(root, file)) : 'gone');
  return hash.digest('hex');
}

/** A clash that nobody worked on is taken back, so that the merge can be tried again with the project as it is now. */
export function reopenMerge(work) {
  const { root, conflict } = work;
  if (git(root, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { allow: [1] })?.trim() !== conflict?.theirs || !conflict) return;
  if (clashState(root, conflict.files) !== conflict.state) {
    throw new WorkHeld('You began to resolve ' + conflict.files.join(', ') + ' in ' + root + '. Commit that merge there, then retry.', { conflict });
  }
  git(root, ['merge', '--abort']);
}

/** The person committed the very draft that this build read and went on with. The version of the build is the newer one. */
function keepOwnDocuments(work, clashes) {
  const { root } = work;
  return clashes.filter(file => {
    const known = [work.inputs?.find(row => row.file === file)?.hash, ...(work.inputsAccepted ?? []).filter(row => row.file === file).map(row => row.now)];
    const stages = work.inputsTaken?.includes(file) ? paths(root, 'ls-files', '-u', '-z', '--', file).map(row => row.split('\t')[0].split(' ')[2]) : [];
    if (!stages.includes('3') || !known.includes(digest(git(root, ['show', ':3:' + file])))) return true;
    if (stages.includes('2')) git(root, ['checkout', '--ours', '--', file]);
    git(root, stages.includes('2') ? ['add', '--', file] : ['rm', '-q', '--', file]);
    return false;
  });
}

/** Settle what can be settled without a person, and commit the merge when nothing is left. Returns the files that still clash. */
function settleClashes(work, found) {
  const { root } = work;
  const clashes = keepOwnDocuments(work, found);
  const log = work.subdir ? work.subdir + '/CHANGELOG.md' : 'CHANGELOG.md';
  if (clashes.length === 1 && clashes[0] === log && combineLog(root, log)) clashes.pop();
  if (!clashes.length) git(root, ['commit', '--no-edit']);
  return clashes;
}

export function combine(work, tip) {
  const { root, target, seal } = work;
  const previous = head(root);
  requireClean(work, previous);
  if (!ancestor(root, seal.commit, previous)) throw new Error('The saved work is missing from this build. Review the private branch.');
  importCommit(root, target, tip);
  if (!ancestor(root, tip, previous)) {
    bringLargeFiles(work, tip);
    try {
      git(root, ['merge', '--no-edit', '--no-ff', '--no-autostash', '--no-overwrite-ignore', tip]);
    } catch (error) {
      const found = paths(root, 'diff', '--diff-filter=U', '--name-only', '-z');
      if (!found.length) throw error;
      const clashes = settleClashes(work, found);
      if (clashes.length) {
        throw new WorkHeld('This build (' + previous.slice(0, 10) + ') and your project (' + tip.slice(0, 10) + ') both changed ' + clashes.join(', ') +
          '. Resolve the clash in ' + root + ' and commit that merge there, then retry.',
        { conflict: { ours: previous, theirs: tip, files: clashes, state: clashState(root, clashes), at: new Date().toISOString() } });
      }
    }
  }
  const commit = head(root);
  requireClean(work, commit);
  if (!ancestor(root, tip, commit) || !ancestor(root, seal.commit, commit)) throw new Error('The merge is missing a required revision.');
  return { commit, previous: tip, tree: line(root, 'rev-parse', commit + '^{tree}') };
}
