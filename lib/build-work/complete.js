/** What follows a verified merge, in the build itself or in a later retry: the completion of the item and the records of the run. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { completeDelivered } from '../build-completion.js';
import { appendBuildHistory, readBuildRecords } from '../build-history.js';
import { selectBuildIdentity, selectBuildWork, withBuildIdentity } from '../build-identity.js';
import { changeBuildRecord } from '../build-record.js';
import { mergeTestWords } from '../merge-test-words.js';
import { head } from './git.js';
import { reasonOf } from './held.js';
import { checkpoint } from './record.js';

/** Run `action` as part of this build: its commands get the limits of the copy. */
export const inBuild = (work, action) => withBuildIdentity(() => {
  selectBuildIdentity(work.buildId);
  selectBuildWork(work);
  return action();
});

/** The merge is proven and the build ended well, and nobody has said yet what that means for the item. */
export const completionOwed = work => Boolean(work.ready && work.delivery && !work.completion);

/** The tests of the revision that was merged: the combination's own when your branch had moved. */
export function testsOf({ ready, delivery, seal, checkedTree, checkedTests }) {
  if (delivery?.testDecision) return delivery.testDecision === 'passed' ? 'passed' : 'no-signal';
  const combined = delivery && delivery.tree !== seal.tree && checkedTree === delivery.tree;
  return combined ? checkedTests : ready.testsAttested ?? 'no-signal';
}

const testsState = work => {
  const tests = testsOf(work);
  return tests !== 'no-signal' ? tests : work.ready.testsRan ? 'unconfirmed' : 'not-run';
};

// The copy holds exactly the merged revision until it is removed. Checks there cannot change the project or meet its drafts.
function evidenceFolder(work) {
  try { if (head(work.root) === work.delivery.commit) return work.cwd; } catch { /* the copy is gone: the project has the commit */ }
  return existsSync(join(work.target, work.subdir)) ? join(work.target, work.subdir) : work.target;
}

/** A guided build has never completed its item. That is said, not guessed from a missing field. */
export const leaveItemOpen = work => checkpoint(work, work.phase,
  { completion: { held: true, reason: 'A guided build leaves the item open. Record its completion by hand.', at: new Date().toISOString() } });

/** Complete the item once. A refusal is an answer too, and it is kept. */
export async function completeWork(work, { visionWriter }) {
  const { ready, delivery } = work;
  try {
    const result = await completeDelivered({
      project: work.project, evidenceRoot: delivery ? evidenceFolder(work) : work.target, code: work.code, mode: work.mode,
      tracksRecord: ready.tracksRecord, itemId: ready.itemId, commit: delivery?.commit ?? null, testsState: testsState(work),
      reviewFixed: ready.reviewFixed, visionWriter,
      evidence: { testsAttested: testsOf(work), testRunProblem: ready.testRunProblem, filesChanged: delivery?.files ?? [], notes: ready.notes, builtVia: ready.builtVia },
    });
    const reason = result.refusal ?? result.roadmapNote;
    checkpoint(work, work.phase, { completion: { held: Boolean(reason), ...(reason && { reason }), at: new Date().toISOString() } });
    return { ...result, testsState: testsState(work) };
  } catch (error) {
    checkpoint(work, work.phase, { completion: { held: true, reason: reasonOf(error), at: new Date().toISOString() } });
    throw error;
  }
}

// The run was recorded as failed when its merge did not happen. A later success is added, the first row stays as it was.
function recordLateMerge(work) {
  const dataDir = join(work.project, '.compose', 'data');
  const { code: featureCode, flowId, buildId, delivery, completion } = work;
  const at = new Date().toISOString();
  const note = mergeTestWords(delivery.testDecision);
  changeBuildRecord(dataDir, { featureCode, flowId, buildId }, record => ({ ...record, status: 'complete', completedAt: at, failureReason: null,
    ...(note && { endNotes: [...(record.endNotes ?? []), note] }),
    ...(completion?.held && { completionHeld: true }) }), { stampPid: false });
  const row = readBuildRecords(dataDir, { limit: Infinity }).builds.find(item => item.featureCode === featureCode && item.flowId === flowId);
  if (!row || row.status === 'complete') return;
  appendBuildHistory(dataDir, { ...row, status: 'complete', completedAt: at, failureReason: null, mergedLater: delivery.commit,
    ...(note && { endNotes: [...(row.endNotes ?? []), note] }),
    ...(completion?.held && { completionHeld: true }) });
}

/** After a merge that the build itself did not see to its end. */
export async function closeMerged(work, { visionWriter } = {}) {
  if (!completionOwed(work)) return;
  if (work.mode === 'gsd') {
    const { closeDeliveredGsd } = await import('../gsd.js');
    closeDeliveredGsd(work);
    return leaveItemOpen(work);
  }
  const { VisionWriter } = await import('../vision-writer.js');
  try { await completeWork(work, { visionWriter: visionWriter ?? VisionWriter.forProject(work.project) }); } catch (error) {
    if (!work.completion) throw error; // not even the reason could be saved, so it stays owed
    console.warn('[build] WARNING: ' + work.code + ' is merged, and its completion could not be recorded. ' + reasonOf(error));
  }
  recordLateMerge(work);
}
