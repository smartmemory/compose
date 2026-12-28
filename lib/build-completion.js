/**
 * The one completion of a delivered build: the record of the item, its status and the board. The build itself calls it after the
 * merge, and so does a later retry of the merge, with the same evidence and the same refusals.
 */
import { completionRefusalWords } from './feature-fault-words.js';
import { resolveMode } from './lifecycle-modes.js';

const warn = (code, text) => console.warn('[completion-gate] ' + code + ': ' + text);

/** Why the item stays open whatever the gate would say, or null. */
function heldBefore({ code, guarded, reviewFixed, noRecord, testsAttested, testRunProblem }) {
  if (noRecord) {
    // Asked first: without a record nothing below can complete it, so any other reason would send the person the wrong way.
    warn(code, 'the item has no record of its own. Build is complete; the feature is NOT marked COMPLETE.');
    return 'The feature was not marked complete, because it has no record of its own: only the roadmap names it. Make its record, then record the completion by hand.';
  }
  // An unreadable test run is no attestation. A guarded project needs one, and so does code that a review fixer changed.
  if ((guarded || reviewFixed) && testsAttested === 'no-signal') {
    warn(code, `tests could not be attested: ${testRunProblem ?? 'the cause was not recorded (resumed build)'}.` +
      (reviewFixed ? ` A review fixer changed code in this build, so ship's test run must pass.` : '') +
      ' Configure guard.testCommand in .compose/compose.json so the test run itself attests, or record the completion explicitly. ' +
      'Build is complete; the feature is NOT marked COMPLETE.');
    return 'The feature was not marked complete, because no test result could be confirmed. Run the tests, then record the completion by hand.';
  }
  if (!guarded && reviewFixed && testsAttested === 'failed') {
    warn(code, "ship's test run failed after a review fixer changed code. Build is complete; the feature is NOT marked COMPLETE.");
    return 'The feature was not marked complete, because the tests failed after the last repair. Repair them and build again.';
  }
  return null;
}

/** An enrolled roadmap takes no completion from a build: the evidence is checked, the status is said, not set. */
async function settle({ gated, store, code, itemId, visionWriter }) {
  if (!gated.ok) {
    const refusal = completionRefusalWords(gated);
    warn(code, `completion refused at ${gated.refusedAt}. ${refusal}`);
    return { refusal, evidenceSaved: Boolean(gated.result), roadmapNote: null };
  }
  let roadmapNote = null;
  if (store.roadmapOwned) {
    const { statusNotStored } = await import('./build-feature-store.js');
    roadmapNote = statusNotStored(code, (await store.getFeature(code))?.status, 'COMPLETE');
    if (roadmapNote) console.warn(`[build] The build of ${code} is done. ${roadmapNote}`);
    await onBoard(visionWriter, itemId, roadmapNote ? 'review' : 'complete', code);
  } else if (gated.partial) {
    warn(code, 'completed, but a projection failed: ' + gated.failures.map(f => `${f.step}: ${f.message} (recover: ${f.recover})`).join('; '));
  }
  return { refusal: null, evidenceSaved: false, roadmapNote };
}

const onBoard = (visionWriter, itemId, status, code) => visionWriter.updateItemStatus(itemId, status, { endOf: code })
  .catch(err => console.warn(`[build] WARNING: the state of ${code} on the board could not be set: ${err.message}`));

/**
 * @param {object} a
 * @param {string} a.project         where the records are
 * @param {string} a.evidenceRoot    the Git folder that has the commit
 * @param {object} a.evidence        { testsAttested, testRunProblem, filesChanged, notes, builtVia }
 * @param {string|null} a.commit     the delivered commit
 * @returns {Promise<{refusal, noRecord, evidenceSaved, roadmapNote}>}
 */
export async function completeDelivered({ project, evidenceRoot, code, mode, tracksRecord, itemId, commit, evidence, testsState, reviewFixed, visionWriter }) {
  const open = { refusal: null, noRecord: false, evidenceSaved: false, roadmapNote: null };
  if (!commit && tracksRecord) {
    await visionWriter.updateItemStatus(itemId, 'review', { endOf: code });
    return { ...open, refusal: 'The feature remains open because this build delivered no changes.' };
  }
  if (!tracksRecord) {
    // Bug and plan modes have no feature.json to gate on (COMP-FIX-HARD T4).
    await visionWriter.updateItemStatus(itemId, 'complete', { endOf: code });
    return open;
  }
  const { completionGate, guardEnabled } = await import('./completion-gate.js');
  const { buildFeatureStore } = await import('./build-feature-store.js');
  const store = await buildFeatureStore(project);
  const noRecord = !store.roadmapOwned && !await store.getFeature(code);
  const { testsAttested, testRunProblem } = evidence;
  const held = heldBefore({ code, guarded: guardEnabled(project), reviewFixed, noRecord, testsAttested, testRunProblem });
  const result = held ? { ...open, refusal: held, noRecord } : { noRecord, ...await settle({ store, code, itemId, visionWriter, gated: await completionGate({
    ...(store.roadmapOwned ? { intent: 'evidence-only' } : {}),
    featureCode: code, commitSha: commit,
    ...(testsAttested === 'no-signal' ? { testsNotAttested: testsState } : { testsPass: testsAttested === 'passed' }),
    filesChanged: evidence.filesChanged ?? [], notes: evidence.notes, builtVia: evidence.builtVia,
    workspaceRoot: project, evidenceRoot, mode: resolveMode(mode), visionItemId: itemId,
    // The gate owns the board (AC-16): only the self-verifying write may say complete.
    visionProjector: ({ featureCode, commitSha, ledgerRef }) =>
      visionWriter.completeItem(itemId, { featureCode, cwd: project, commitSha, ledgerRef }),
  }) }) };
  if (result.refusal) await onBoard(visionWriter, itemId, 'review', code);
  return result;
}
