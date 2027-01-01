/**
 * What a person can do with a kept build: merge it again or discard it. One place for the command line, the server and the pages,
 * so that all of them say the same sentence. Contract: docs/private-builds.md.
 */
import { existsSync } from 'node:fs';
import { claimBuildStart, startIsClaimed } from '../build-start-claim.js';
import { forgetRun } from '../unfinished-runs.js';
import { closeMerged, completionOwed, inBuild } from './complete.js';
import { commandsLeft, engineAuditOf } from './engine-audit.js';
import { checkInspection } from './inspection.js';
import { mergeSaved } from './finish.js';
import { keepAttempt, reasonOf, WorkHeld } from './held.js';
import { checkpoint, readWork } from './record.js';
import { discardWork, recoverWork } from './recovery.js';
import { finishWork } from './runtime.js';

/** `status` is the HTTP answer. `work` is the receipt as it is now. */
export class ActionRefused extends Error {
  constructor(status, message, work) {
    super(message);
    this.name = 'ActionRefused';
    this.status = status;
    this.work = work;
  }
}

// 1. What is possible

function whyNoMerge(work) {
  if (work.phase === 'removing') return 'This copy was being deleted and nothing says why. Look at it, then discard it.';
  if (work.phase === 'paused') return 'This build waits for a decision. Answer it first.';
  if (['creating', 'setup', 'setup-failed'].includes(work.phase)) return 'No agent ran in this copy, so there is nothing to merge. Start the build again.';
  if (!existsSync(work.root)) return 'The build folder ' + work.root + ' is missing. Its work cannot be merged. Start the build again.';
  if (!work.ready) return 'The run did not end well, so there is no checked result to merge. Start the build again.';
  if (work.seal && !work.seal.files?.length) return 'This build made no changes, so there is nothing to merge.';
  return null;
}

/** For each action null, or the sentence that says why it is not possible. A hold or a clash does not stop a new try. */
export function workActions(work, { claimed = false } = {}) {
  const both = why => ({ integrate: why, discard: why });
  if (work.phase === 'unreadable') return both('The receipt of this build cannot be read. ' + work.reason);
  if (work.delivery) return both('This build is already merged as ' + work.delivery.commit.slice(0, 10) + '.');
  if (work.phase === 'removed') return both(work.discarded ? 'This build was discarded.' : 'This copy held no work and was removed.');
  if (claimed) return both('A run of ' + work.code + ' is going on. Wait until it ends, or stop it.');
  if (work.phase === 'removing' && (work.discarded || work.reclaimed)) return both('This copy is being deleted.');
  return { integrate: whyNoMerge(work),
    discard: work.incoming ? 'A merge of this build has begun and its end is not proven. Merge it again first.' : null };
}

// 2. One action at a time, on what the person saw

const storage = new Set(['ENOSPC', 'EACCES', 'EPERM', 'EROFS', 'EIO', 'EDQUOT']);

function load(project, id) {
  try { return readWork(project, id); } catch (error) {
    if (/identifier/.test(error.message)) throw new ActionRefused(400, 'This is not the id of a build folder.');
    if (error.code === 'ENOENT') throw new ActionRefused(404, 'There is no build with the id ' + id + ' in this project.');
    throw new ActionRefused(503, 'The receipt of this build cannot be read. ' + error.message);
  }
}

function refusal(error, work) {
  if (error instanceof ActionRefused) return error;
  return new ActionRefused(storage.has(error.code) ? 503 : 409, reasonOf(error), work);
}

async function act({ project, id, expected, kind }, { repeated, run }) {
  const seen = load(project, id);
  if (repeated(seen)) return { ok: true, work: seen, repeated: true, ...(seen.completion && { completion: seen.completion }) };
  let release;
  try { release = claimBuildStart(project, seen.code, kind); } catch (error) {
    if (error.code !== 'BUILD_ALREADY_CLAIMED') throw refusal(error, seen);
    throw new ActionRefused(409, error.message, seen);
  }
  let work;
  try {
    work = load(project, id);
    if (repeated(work)) return { ok: true, work, repeated: true, ...(work.completion && { completion: work.completion }) };
    if (expected?.phase !== work.phase || expected?.updatedAt !== work.updatedAt) {
      throw new ActionRefused(409, 'This build changed since you looked at it. Look again, then decide.', work);
    }
    if (!work.delivery) checkInspection(work, expected, kind);
    await inBuild(work, () => run(work));
    return { ok: true, work, ...(work.completion && { completion: work.completion }) };
  } catch (error) { throw refusal(error, work ?? seen); } finally { release(); }
}

function require(work, action) {
  const why = workActions(work)[action];
  if (why) throw new ActionRefused(409, why, work);
}

// 3. Merge again

// The engine is asked again: a command that ended meanwhile no longer stands in the way.
async function settleCommands(work, given) {
  const { StratumMcpClient } = await import('../stratum-mcp-client.js');
  const { resolveStratumMcpConnection } = await import('../stratum-engine.js');
  const stratum = given ?? new StratumMcpClient();
  try {
    if (!given) await stratum.connect(resolveStratumMcpConnection(work.project));
    if (commandsLeft(await engineAuditOf(stratum, work.flowId))) {
      throw new WorkHeld('Compose still cannot confirm that every command of this run ended. Stop what is left of it, then merge again.', { hold: { kind: 'commands' } });
    }
  } finally { if (!given) await stratum.close(); }
  forgetRun(work.project + '/.compose/data', work.flowId);
  checkpoint(work, work.phase, { hold: null });
}

/** Merge a saved build. `approve` = the commit of the combination that the person looked at. */
export const integrateSaved = ({ project, id, expected, approve, signal, visionWriter, stratum }) => act({ project, id, expected, kind: 'merge' }, {
  repeated: work => Boolean(work.delivery && !completionOwed(work)),
  async run(work) {
    if (!work.delivery) {
      require(work, 'integrate');
      try {
        if (work.hold?.kind === 'commands') {
          await settleCommands(work, stratum);
          checkInspection(work, expected, 'merge');
        }
        if (work.inputsChanged) checkpoint(work, work.phase, { inputsAccepted: work.inputsChanged, inputsChanged: null }); // the person has read it
        if (!await mergeSaved(work, { recheck: true, approve, signal, destination: expected.destination })) throw new Error('This build made no changes, so there is nothing to merge.');
      } catch (error) {
        keepAttempt(work, error);
        if (!work.delivery) await finishWork(work, { status: 'complete' });
        throw error;
      }
    }
    try { await closeMerged(work, { visionWriter }); } catch (error) {
      console.warn('[build] WARNING: ' + work.code + ' is merged, and what follows it is not finished. The next start of Compose tries again. ' + reasonOf(error));
    }
    await finishWork(work, { status: 'complete' });
  },
});

// 4. Discard

/** Delete a copy with its unmerged work. `confirm` is the id again, so that a wrong button cannot do it. */
export async function discardSaved({ project, id, confirm, expected }) {
  if (confirm !== id) throw new ActionRefused(409, 'The confirmation names another build. Nothing was deleted.', load(project, id));
  return act({ project, id, expected, kind: 'discard' }, {
    repeated: work => work.phase === 'removed' && Boolean(work.discarded),
    async run(work) {
      if (work.incoming || ['creating', 'setup'].includes(work.phase)) {
        await recoverWork(work);
        if (work.phase === 'removed' && work.reclaimed) return;
        if (!work.delivery) checkInspection(work, expected, 'discard');
      }
      if (['creating', 'setup'].includes(work.phase)) throw new ActionRefused(409, 'Git still writes to this copy. Wait a moment and try again.', work);
      require(work, 'discard');
      await discardWork(work);
      if (work.flowId) forgetRun(project + '/.compose/data', work.flowId);
    },
  });
}

/** For a reader: the actions of one receipt, with the claim looked up. */
export const actionsOf = work => workActions(work, { claimed: Boolean(work.code) && startIsClaimed(work.project, work.code) });
