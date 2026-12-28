/** Reconcile a candidate in its private folder, then fast-forward one checked target under a short Git-wide lock. */
import { join } from 'node:path';
import { withDirLock } from '../dir-lock.js';
import { assertOwned, checkpoint, contains } from './record.js';
import { hookPlace } from './git-settings.js';
import { ancestor, checkOperation, filesBetween, git, head, line, paths, targetTip, tree } from './git.js';
import { requireClean } from './seal.js';
import { combine, importCommit, reopenMerge } from './combine.js';
import { reasonOf, WorkHeld } from './held.js';
import { dropDeadLock, takeBackMerge } from './interrupted.js';
import { draftsInTheWay, keptDrafts, moveDrafts, notMoved, returnDrafts } from './drafts.js';
import { checkInputs } from './inputs.js';
import { giveLargeFiles } from './large-files.js';
import { filesInTheWay } from './overlaps.js';

const ref = work => 'refs/compose/builds/' + work.id;
const locked = (work, run) => withDirLock(join(work.common, 'compose-delivery.lock'), run);

// Repeat a failed delivery from its retained commit. Neither a provider nor a user is called under this lock.
export async function deliverWork(work, { verify, approve, validate = () => {}, signal } = {}) {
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
    if (candidate.tree !== work.seal.tree) await proveCombination(work, candidate, { verify, approve, signal });
    signal?.throwIfAborted();
    const delivery = await locked(work, () => {
      if (targetTip(work) !== tip) return null;
      checkInputs(work);
      validate(candidate);
      signal?.throwIfAborted();
      return publish(work, candidate);
    });
    if (delivery) return delivery;
  }
  throw new Error('The target kept moving during delivery. Retry the saved work when it settles.');
}

// The checks prove one exact tree. A person's yes is asked for afterwards and is valid for that tree only.
async function proveCombination(work, candidate, { verify, approve, signal }) {
  const { commit, tree: result } = candidate;
  if (work.checkedTree !== result) {
    checkpoint(work, 'checking', { candidate });
    const proof = await verify?.({ ...candidate, cwd: work.cwd, signal });
    if (!proof) {
      throw new WorkHeld('Run the required checks on the combined project before retrying delivery.', { hold: { kind: 'checks' } });
    }
    requireClean(work, commit);
    checkpoint(work, 'checked', { checkedTree: result, checkedTests: proof === true ? 'passed' : proof.testsAttested });
  }
  if (approve && work.approvedTree !== result) {
    signal?.throwIfAborted();
    await approve(candidate);
    requireClean(work, commit);
    checkpoint(work, 'checked', { approvedTree: result });
  }
}

// The journal records the exact incoming revision before it can change the working folder.
function publish(work, incoming) {
  const { target, root } = work;
  const { commit, previous } = incoming;
  requireClean(work, commit);
  checkOperation(target);
  const files = filesBetween(root, previous, commit);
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
    importCommit(target, root, commit, ref(work));
    if (targetTip(work) !== previous || line(target, 'rev-parse', ref(work)) !== commit) {
      throw new Error('The target changed during delivery. Retry the retained work.');
    }
    git(target, [...quietHooks(target, files), 'merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', '--no-edit', commit]);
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
function quietHooks(target, files) {
  const place = hookPlace(target);
  if (place === null || !files.some(file => contains(place, file))) return [];
  console.warn('[build] This merge changes the Git hooks of the project (' + (place || 'top folder') + '), so none of them ran for it. Read them before your next commit.');
  return ['-c', 'core.hooksPath=/dev/null'];
}

function isMerged(work, commit) {
  try { return ancestor(work.target, commit, targetTip(work)); } catch { return false; }
}

function unchangedTarget(work) {
  const { target, incoming, root } = work;
  try {
    checkOperation(target);
    const stayed = notMoved(work); // a document that was not moved away yet is no trace of the merge
    const files = filesInTheWay(target, filesBetween(root, incoming.previous, incoming.commit), incoming.previous);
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
