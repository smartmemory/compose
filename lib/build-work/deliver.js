/** Reconcile a candidate in its private folder, then fast-forward one checked target under a short Git-wide lock. */
import { join } from 'node:path';
import { withDirLock } from '../dir-lock.js';
import { askApproval, authorityChanges, requireSameReview, versionWords } from './authority.js';
import { changesHookFolder } from './project-files.js';
import { assertOwned, checkpoint } from './record.js';
import { hookPlace } from './git-settings.js';
import { ancestor, checkOperation, filesBetween, git, head, line, paths, targetTip, tree } from './git.js';
import { requireClean } from './seal.js';
import { combine, reopenMerge } from './combine.js';
import { reasonOf, WorkHeld } from './held.js';
import { dropDeadLock, takeBackMerge } from './interrupted.js';
import { draftsInTheWay, keptDrafts, moveDrafts, notMoved, returnDrafts } from './drafts.js';
import { checkInputs } from './inputs.js';
import { giveLargeFiles } from './large-files.js';
import { filesInTheWay } from './overlaps.js';

const ref = work => 'refs/compose/builds/' + work.id;
const locked = (work, run) => withDirLock(join(work.common, 'compose-delivery.lock'), run);

// Repeat a failed delivery from its retained commit. Neither a provider nor a user is called under this lock.
export async function deliverWork(work, { verify, approve, review, validate = () => {}, signal } = {}) {
  if (work.delivery) return work.delivery;
  if (!work.seal?.commit || !work.seal.files.length) throw new Error('No changed revision to deliver. The item stays open.');
  assertOwned(work);
  signal?.throwIfAborted();
  const already = await locked(work, () => recoverDelivery(work));
  if (already) return already;
  reopenMerge(work);
  for (let attempt = 0; attempt < 3; attempt++) {
    signal?.throwIfAborted();
    const tip = targetTip(work);
    const candidate = combine(work, tip);
    const { files, authority } = authorityChanges(work, tip, candidate.commit);
    verifyCandidate(work, candidate, tip);
    await proveCandidate(work, candidate, authority, { verify, approve, review, signal });
    signal?.throwIfAborted();
    const delivery = await locked(work, () => {
      if (targetTip(work) !== tip) return null;
      checkInputs(work);
      validate(candidate);
      signal?.throwIfAborted();
      requireSameReview(work, candidate, files, authority);
      return publish(work, candidate, files);
    });
    if (delivery) return delivery;
  }
  throw new Error('The target kept moving during delivery. Retry the saved work when it settles.');
}

// Check both parents and the exact resulting tree in the receiving project.
export function verifyCandidate({ target, seal }, { commit, tree: expected }, tip) {
  if (tree(target, commit) !== expected || !ancestor(target, tip, commit) || !ancestor(target, seal.commit, commit)) {
    throw new Error('The received tree does not match the saved revision. Nothing was merged.');
  }
}

// Checks prove a tree. A change to owner authority always needs a person's yes to the exact incoming commit.
async function proveCandidate(work, candidate, authority, { verify, approve, review, signal }) {
  const { commit, tree: result } = candidate;
  const combined = result !== work.seal.tree;
  if (combined && work.checkedTree !== result) {
    checkpoint(work, 'checking', { candidate });
    const proof = await verify?.({ ...candidate, cwd: work.cwd, signal });
    if (!proof) {
      throw new WorkHeld('Run the required checks on the combined project before retrying delivery.', { hold: { kind: 'checks' } });
    }
    requireClean(work, commit);
    checkpoint(work, 'checked', { checkedTree: result, checkedTests: proof === true ? 'passed' : proof.testsAttested });
  }
  const needsAuthority = authority && (work.ready?.authorityApproved !== commit || work.ready?.authorityReview !== authority.key);
  const newCombination = combined && work.approvedTree !== result;
  const needsReview = newCombination && review && work.reviewed;
  const extraCheck = newCombination && approve;
  if (!needsAuthority && !needsReview && !extraCheck) return;
  signal?.throwIfAborted();
  if (needsAuthority || needsReview) {
    // A merge of a newer commit can keep the sealed tree. Remember what was shown so a retry recognizes it.
    if (commit !== work.seal.commit && work.candidate?.commit !== commit) checkpoint(work, work.phase, { candidate });
    const moved = work.reviewed ? 'Your branch moved since this build was reviewed. ' : 'Your branch moved. ';
    const words = combined ? moved + versionWords('The combination', commit, work.checkedTests)
      : versionWords('The version', commit, work.ready?.testsAttested);
    await askApproval(work, candidate, { ...review, authority, words });
  }
  if (extraCheck) await approve(candidate);
  requireClean(work, commit);
  if (combined) checkpoint(work, 'checked', { approvedTree: result });
}

// The journal records the exact incoming revision before it can change the working folder.
function publish(work, incoming, files) {
  const { target } = work;
  const { commit, previous } = incoming;
  requireClean(work, commit);
  checkOperation(target);
  const inTheWay = filesInTheWay(target, files, previous);
  const drafts = draftsInTheWay(work, inTheWay);
  const own = inTheWay.filter(file => !drafts.includes(file));
  if (own.length) {
    throw new WorkHeld('Your project has its own changes in ' + own.slice(0, 12).join(', ') + (own.length > 12 ? ' and more' : '') +
      '. Nothing was merged. Commit or move them, then retry.');
  }
  giveLargeFiles(work, commit);
  checkpoint(work, 'delivering', { incoming });
  try {
    moveDrafts(work, drafts);
    git(target, ['update-ref', ref(work), commit, '']);
    if (targetTip(work) !== previous || line(target, 'rev-parse', ref(work)) !== commit) {
      throw new Error('The target changed during delivery. Retry the retained work.');
    }
    const checks = quietHooks(target, files);
    git(target, [...checks, 'merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', '--no-edit', commit],
      { projectAction: 'delivery' });
    return confirm(work, incoming);
  } catch (error) {
    // A hook of the project that runs after the merge can fail or take too long. The merge is a fact by then.
    if (isMerged(work, commit)) {
      console.warn('[build] The work is merged, but a step after the merge did not end well. ' + reasonOf(error));
      return confirm(work, incoming);
    }
    // Git itself is still there to say no. Close the journal unless the project shows a change.
    if (unchangedTarget(work)) closeJournal(work);
    throw error;
  } finally {
    dropRef(work, commit);
  }
}

// A merge starts hooks of the project. One that this very merge brings was never run by the person, so it has to wait for the next time.
export function quietHooks(target, files) {
  const place = hookPlace(target);
  if (!changesHookFolder(target, place, files)) return [];
  console.warn('[build] This merge changes the Git hooks of the project (' + (place || 'top folder') + '), so Compose skips the configured hook folder for this merge. Check those files before another merge or Git command.');
  return ['-c', 'core.hooksPath=/dev/null'];
}

function isMerged(work, commit) {
  try { return ancestor(work.target, commit, targetTip(work)); } catch { return false; }
}

function unchangedTarget(work) {
  const { target, incoming } = work;
  try {
    checkOperation(target);
    const stayed = notMoved(work); // a document that was not moved away yet is no trace of the merge
    const files = filesInTheWay(target, filesBetween(target, incoming.previous, incoming.commit), incoming.previous);
    return head(target) === incoming.previous && files.every(file => stayed.has(file));
  } catch { return false; } // unclear: the journal stays, the recovery looks again
}

// Do not remove a ref whose owner or commit no longer matches the receipt.
export function removeRef(work, commit) {
  if (git(work.target, ['show-ref', '--verify', '--quiet', ref(work)], { allow: [1] }) !== null) {
    git(work.target, ['update-ref', '-d', ref(work), commit]);
  }
}

/** What the merge came to is the news here, not a small ref that stayed behind. */
function dropRef(work, commit) {
  try { removeRef(work, commit); } catch (error) {
    console.warn('[build] The reference ' + ref(work) + ' in ' + work.target + ' could not be removed, which does no harm. ' + reasonOf(error));
  }
}

function confirm(work, { aside: given, ...incoming }) {
  const aside = given ?? work.incoming?.aside; // the journal knows what was moved away
  const { commit } = incoming;
  const { target, seal } = work;
  if (!ancestor(target, seal.commit, commit) || tree(target, commit) !== incoming.tree || !ancestor(target, commit, head(target))) {
    throw new Error('Could not verify the integrated revision. Inspect the target before retrying.');
  }
  const delivery = { ...incoming, files: seal.files, at: new Date().toISOString() };
  checkpoint(work, 'delivered', { delivery, reason: null, hold: null, conflict: null });
  const draftsKept = keptDrafts(work, { aside });
  if (draftsKept.length) checkpoint(work, 'delivered', { draftsKept });
  return delivery;
}

// A crash after the fast-forward must not run the merge twice, even if a different build has since landed.
export function recoverDelivery(work) {
  const tip = targetTip(work);
  const { incoming } = work;
  if (!incoming) return null;
  const lockDropped = dropDeadLock(work);
  checkOperation(work.target);
  dropRef(work, incoming.commit);
  if (git(work.target, ['cat-file', '-e', incoming.commit + '^{commit}'], { allow: [1, 128] }) === null) return closeJournal(work);
  if (ancestor(work.target, incoming.commit, tip)) return confirm(work, incoming);
  takeBackMerge(work, lockDropped);
  return closeJournal(work);
}

// The project is as it was before this merge began.
function closeJournal(work) {
  returnDrafts(work);
  checkpoint(work, 'retained', { incoming: null });
  return null;
}
