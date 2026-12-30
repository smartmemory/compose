/** Commit only the net Git contents of a stopped private checkout. Never stage the user's index. */
import { reasonOf, WorkHeld } from './held.js';
import { releaseInputs } from './inputs.js';
import { assertOwned, checkpoint } from './record.js';
import { checkPrivate, filesBetween, git, head, line, paths, tree } from './git.js';
import { checkOtherRepositories } from './submodules.js';

export function pendingFiles(root) {
  const staged = paths(root, 'diff', '--cached', '--name-only', '--no-renames', '-z', '--');
  const edited = paths(root, 'diff', '--name-only', '--no-renames', '-z', '--');
  const added = paths(root, 'ls-files', '-o', '--exclude-standard', '-z');
  return { staged, unstaged: [...edited, ...added] };
}

export function requireClean(work, commit) {
  const actual = checkPrivate(work);
  const { staged, unstaged } = pendingFiles(work.root);
  if (actual !== commit || staged.length || unstaged.length) {
    const changes = [...new Set([...staged, ...unstaged])].slice(0, 12).join(', ') || 'the changed commit';
    throw new Error('The build changed after checks. Review ' + changes + ' in ' + work.root);
  }
}

/** What an earlier try staged follows the files as they are now. A version that somebody else staged stays as it is. */
export function stageAgain(work) {
  const { root, stagedTree } = work;
  if (!stagedTree || line(root, 'write-tree') !== stagedTree || !pendingFiles(root).unstaged.length) return;
  git(root, ['add', '-A', '--', '.']);
  checkpoint(work, work.phase, { stagedTree: line(root, 'write-tree') });
}

// Reject a staged version before Git could silently replace it with a different working copy.
function stageChanges(work) {
  const { root } = work;
  const { staged, unstaged } = pendingFiles(root);
  const modified = new Set(unstaged);
  const mixed = staged.filter(file => modified.has(file));
  if (mixed.length) throw new Error('Review different staged and working versions of ' + mixed.join(', ') + ' in ' + root + '. Stage the one you want, then merge again.');
  if (unstaged.length) git(root, ['add', '-A', '--', '.']);
  checkOtherRepositories(root);
  const expectedTree = line(root, 'write-tree');
  checkpoint(work, 'sealing', { stagedTree: expectedTree });
  return expectedTree;
}

export function sealWork(work, { message, validate = () => {} } = {}) {
  assertOwned(work);
  if (work.delivery) throw new Error('This build has already been delivered.');
  const { root } = work;
  checkPrivate(work);
  checkpoint(work, 'sealing');
  releaseInputs(work);
  const expected = stageChanges(work);
  validate({ root, tree: expected });
  if (expected !== tree(root)) commitWork(work, message || 'build(' + work.code + '): deliver work');
  const commit = head(root);
  requireClean(work, commit);
  const saved = tree(root, commit);
  const hookFiles = saved === expected ? null : acceptHookChanges(work, { expected, saved, validate });
  const files = filesBetween(root, work.start ?? work.base, commit);
  const seal = { commit, tree: saved, files, ...(hookFiles && { hookFiles }) };
  checkpoint(work, 'sealed', { seal, stagedTree: null, reason: null, hold: null });
  return seal;
}

// A hook may refuse today and agree tomorrow. What it staged before that is noted, so that the next try is not mistaken for a person's edit.
function commitWork(work, message) {
  const { root } = work;
  const before = head(root);
  try { git(root, ['commit', '-m', message]); } catch (error) {
    if (error.code === 'BUILD_COMMAND_UNAVAILABLE') throw error;
    if (head(root) !== before) return console.warn('[build] The work is saved, and a hook that runs after the commit did not end well. ' + reasonOf(error));
    checkpoint(work, 'sealing', { stagedTree: line(root, 'write-tree') });
    throw new WorkHeld('Git did not save the work of this build, often because a commit hook of the project refused it. ' + reasonOf(error) +
      ' Nothing was merged. Remove the cause and merge again, or start the build again.', { hold: { kind: 'checks' }, cause: error });
  }
}

// A hook that formats and stages is part of the project. What it saved is the result, and no earlier check speaks for it.
function acceptHookChanges(work, { expected, saved, validate }) {
  validate({ root: work.root, tree: saved });
  const changed = filesBetween(work.root, expected, saved);
  checkpoint(work, 'sealing', { hookChanged: changed });
  console.log('The commit hook of this project changed ' + changed.slice(0, 12).join(', ') + (changed.length > 12 ? ' and ' + (changed.length - 12) + ' more' : '') +
    '. The tests run again on that version before the merge.');
  return changed;
}
