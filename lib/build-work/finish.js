/** Seal before the final gate and prove the delivered revision. Failed delivery never implies completion. */
import { requireNoFailure, testRevision } from './test-proof.js';
import { deliverWork } from './deliver.js';
import { filesBetween, head } from './git.js';
import { renewPolicy } from './git-settings.js';
import { holdSave, WorkHeld } from './held.js';
import { inspectCopy } from './inspection.js';
import { requireHealth } from './owed.js';
import { requireProjectRecords } from './project-files.js';
import { checkpoint } from './record.js';
import { pendingFiles, requireClean, sealWork, stageAgain } from './seal.js';
import { privateChanges } from './runtime.js';
import { checkShip } from './ship-guards.js';

export { checkCombination } from './test-proof.js';
export { keepAttempt } from './held.js';

// 1. Save the work in the copy

export async function sealBuild(work, description, run = work.ready?.guard, { inspected = false } = {}) {
  const summary = String(description ?? work.code).split('\n')[0].slice(0, 72);
  const message = (work.mode === 'bug' ? 'fix' : 'feat') + '(' + work.code + '): ' + summary;
  stageAgain(work);
  const files = privateChanges(work);
  requireProjectRecords(work, files);
  const before = inspected && inspectCopy(work).copyRevision;
  await checkShip({ project: work.project, copy: work.cwd, files, run });
  if (inspected && inspectCopy(work).copyRevision !== before) {
    throw new Error('The private copy changed while it was being checked. Nothing was merged. Inspect the current files and decide again.');
  }
  return sealWork(work, { message, validate: ({ root, tree }) => requireProjectRecords(work, filesBetween(root, work.start ?? work.base, tree)) });
}

export async function privateShip(work, context, description, { builtVia, progress, signal }) {
  // The run is paid for. If only the save is refused now, everything a later merge needs is in the receipt already, and what it owes too.
  const facts = context.mergeFacts?.({ notes: description, builtVia });
  const ready = facts && { ...facts, owed: await context.owedFacts() };
  if (ready) checkpoint(work, work.phase, { ready: { at: new Date().toISOString(), ...ready } });
  const run = ready?.guard ?? { code: context.featureCode, buildId: context.build_id, since: context.buildStartedAt, featuresDir: context.featuresDir };
  let seal;
  try { seal = await sealBuild(work, description, run); } catch (error) {
    if (ready) holdSave(work, error);
    context.recordCompletionEvidence?.({ testsAttested: 'no-signal', testRunProblem: 'the private revision could not be saved' });
    throw error;
  }
  if (ready) checkpoint(work, work.phase, { ready: null }); // the steps that follow may still say no
  const commit = seal.files.length ? seal.commit : null;
  progress?.toolUse('ship', 'Running tests on the saved version...');
  let proof;
  try {
    proof = await testRevision(work, seal, work.hookChanged ? facts?.preMergeGate : [], { signal, say: progress ? text => progress.info(text) : undefined });
  } catch (error) {
    if (ready && error.hold?.slot) { checkpoint(work, work.phase, { ready: { at: new Date().toISOString(), ...ready } }); holdSave(work, error); } // only the tests are left to do
    throw error;
  }
  const { testsAttested, testSummary, testRunProblem } = proof;
  if (work.hookChanged && testsAttested !== 'failed') checkpoint(work, 'checked', { hookChanged: null });
  const filesChanged = seal.files;
  const result = {
    phase: 'ship', artifact: commit ?? 'no-changes', outcome: 'complete', commit, filesChanged, testsAttested,
    summary: commit ? 'Saved ' + commit.slice(0, 10) + ' in the private build. Delivery pending.' : 'No changes to deliver.',
    ...(testSummary.parsed ? { test_count: testSummary.test_count, pass_rate: testSummary['pass_rate'] } : {}),
  };
  const evidence = { commitSha: commit, filesChanged, notes: description, builtVia, testsAttested, testSummary, testRunProblem };
  context.recordCompletionEvidence?.(evidence);
  return { result, evidence };
}

// 2. Merge what is saved

/** A person may correct the copy before the next try. That is new work: saved, tested and, if there was a review, approved like the rest. */
function reopenSeal(work) {
  const { root, seal, candidate } = work;
  if (!seal || work.incoming || work.conflict) return;
  const { staged, unstaged } = pendingFiles(root);
  if (!staged.length && !unstaged.length && (candidate || head(root) === seal.commit)) return;
  console.log('[build] The copy changed since it was saved' + ([...staged, ...unstaged].length ? ': ' + [...new Set([...staged, ...unstaged])].slice(0, 12).join(', ') : '') + '. The change is saved and tested as a part of this build.');
  checkpoint(work, work.phase, { seal: null, candidate: null, checkedTree: null, checkedTests: null, approvedTree: null, ...(candidate && { start: candidate.previous }),
    ready: { ...work.ready, recheck: true, ...(work.reviewed && { approve: true }), ...(seal.hookFiles && { hookFiles: seal.hookFiles }) } });
}

async function saveAgain(work, recheck, inspected) {
  if (recheck) checkpoint(work, work.phase, { ready: { ...work.ready, recheck: true } });
  try { await sealBuild(work, work.ready.description, work.ready.guard, { inspected }); } catch (error) { holdSave(work, error); throw error; }
  const { hookFiles, ...ready } = work.ready;
  if (hookFiles) checkpoint(work, work.phase, { ready, seal: { ...work.seal, hookFiles: [...new Set([...hookFiles, ...work.seal.hookFiles ?? []])] } });
}

/**
 * Merge a finished build. Used by the build itself and by every later retry. No agent runs and no model is called.
 * `destination`: the commit of the receiving branch that a person inspected together with this copy. Any other one is refused.
 */
export async function mergeSaved(work, { signal, recheck = false, approve, confirm, destination } = {}) {
  if (!work.ready) throw new Error('The run did not end well, so there is no checked result to merge. Start the build again.');
  requireHealth(work);
  if (recheck) { // a person asks
    renewPolicy(work);
    reopenSeal(work);
  } else if (work.seal && !work.candidate && !work.incoming && !work.conflict) requireClean(work, work.seal.commit);
  if (!work.seal) await saveAgain(work, recheck, Boolean(destination));
  if (!work.seal.files.length) return null;
  if (!recheck) {
    requireNoFailure(work.testProof, work.cwd);
    requireNoFailure(work.ready, work.cwd);
  }
  return deliverWork(work, { signal, destination, review: { approve, confirm, recheck } });
}

/** Everything a later retry needs is saved first: the program may end at any moment of the merge. */
export async function integrateBuild(work, { ready, commandHold, confirm, signal }) {
  checkpoint(work, work.phase, { status: 'complete', ready: { at: new Date().toISOString(), ...ready } });
  if (commandHold) {
    throw new WorkHeld('The item remains open because Compose could not confirm that every command ended. Check that they are gone, then merge again.',
      { hold: { kind: 'commands' } });
  }
  return mergeSaved(work, { confirm, signal });
}
