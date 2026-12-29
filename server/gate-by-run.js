/**
 * gate-by-run.js: the approvals Stratum lists by run and step, seen as the approvals of Compose's own list.
 *
 * One approval can be answered on two pages. Both answers go through Compose's record, which takes one: the program that waits
 * reads it there and carries it out. What Compose has no record of goes to the engine as before.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { alreadyAnswered } from '../lib/gate-answer.js';
import { recordOfRun } from '../lib/build-record.js';
import { readBuildHistory } from '../lib/build-history.js';
import { driverState, stopRequestFor } from '../lib/build-stop.js';
import { lookupBuildCancel } from '../lib/build-cancel.js';
import { gateClosure } from '../lib/gate-state.js';
import { flowWorkspace, gateInEngine } from '../lib/flow-state.js';
import { unfinishedRuns } from '../lib/unfinished-runs.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { approvalProjects } from './approval-project.js';
import { getTargetRoot } from './project-root.js';

const OUTCOME = { approve: 'approve', revise: 'revise', reject: 'kill' };
const RESULT = { approve: 'the run goes on', revise: 'the step is done again', kill: 'the run stops' };
const NOBODY_LEFT = 'It ended before an answer counted.';
const todo = (mode) => (mode === 'new'
  ? 'The New that asked for this approval is not running any more, so nothing would go on. Start New again.'
  : 'The build that asked for this approval is not running, so nothing would go on. Continue the build in Compose, then answer.');

const readJson = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };

/** The mode of a run whose program has ended, or null: it lives, or nothing proves that it does not. */
function endedMode(dataDir, flowId) {
  const record = recordOfRun(dataDir, flowId) ?? unfinishedRuns(dataDir).find((run) => run.flowId === flowId);
  if (!record?.pid || driverState(record) !== 'gone') return null;
  return record.mode ?? 'feature';
}

/** The newest approval of that step in Compose's list, in the open project or in the run's own. Null: Compose has none. */
function recordOf(runId, stepId, project = getTargetRoot()) {
  for (const root of new Set([project, flowWorkspace(runId)])) {
    const dataDir = root && join(root, '.compose', 'data');
    const gate = dataDir && readJson(join(dataDir, 'vision-state.json'))?.gates?.findLast((g) => g.flowId === runId && g.stepId === stepId);
    if (gate) return { root, dataDir, gate };
  }
  return null;
}

/**
 * An answer from a Stratum page. Null: not Compose's to take (no record, or the page shows an earlier round), the engine answers.
 * Else what the page shows: `{ ok: true, outcome, result }` or `{ ok: false, kind: 'conflict'|'error', code, message }`.
 */
export async function answerByRun(runId, stepId, action, { gateToken, note, resolvedBy } = {}) {
  const outcome = OUTCOME[action];
  const found = outcome && recordOf(runId, stepId);
  if (!found) return null;
  const { answer, token } = gateInEngine(found.gate);
  if (answer || !token || token !== gateToken) return null;
  const conflict = (first) => ({ ok: false, kind: 'conflict', code: 'not used', message: alreadyAnswered(first) });
  if (gateClosure(found.gate)) return { ok: false, kind: 'conflict', code: 'not used', message: gateClosure(found.gate) };
  if (found.gate.status === 'resolved') return conflict(found.gate.outcome);
  const mode = endedMode(found.dataDir, runId);
  if (mode) return { ok: false, kind: 'error', code: 'nothing is running', message: todo(mode) };
  if (found.gate.status !== 'pending') return null; // its time in Compose's list is up, its program still waits for the engine
  const taken = await VisionWriter.forProject(found.root).resolveGate(found.gate.id, outcome, note, resolvedBy ?? 'human');
  if (taken?.alreadyResolved) return conflict(taken.gateOutcome ?? taken.gate?.outcome);
  return { ok: true, runId, stepId, outcome, result: RESULT[outcome] };
}

/** Stratum's open approvals without the ones Compose has an answer to. `stopped`: nobody waits for the answer, and what to do. */
export function openByRun(gates, project = getTargetRoot()) {
  const open = gates.flatMap((row) => {
    const runId = row.runId ?? row.flow_id;
    const found = recordOf(runId, row.stepId ?? row.step_id, project);
    if (!found || gateInEngine(found.gate).answer) return [row];
    const mode = endedMode(found.dataDir, runId);
    if (mode) return [{ ...row, stopped: todo(mode) }];
    return found.gate.status === 'resolved' ? [] : [row];
  });
  return approvalProjects(open, project);
}

/**
 * How an open approval of Compose's list was settled without it: answered in the engine, or nobody waits for it any more. Null:
 * it is still open. A build that is not running keeps its approval, because continuing the build takes the answer.
 */
// The engine never asks these two questions. When a new run has already
// taken the active slot, use the previous run's completed history, never
// the disappearance of its driver (which by itself permits Resume).
function followUpClosure(gate, dataDir) {
  if (!['second_opinion_gate', 'draft_patch_gate'].includes(gate.stepId)) return null;
  const record = recordOfRun(dataDir, gate.flowId);
  if (record) {
    if (record.status === 'aborted') return 'stopped';
    if (['complete', 'killed'].includes(record.status)) return 'ended';
    return null;
  }
  const past = readBuildHistory(dataDir, { limit: Infinity }).find(row => row.flowId === gate.flowId);
  return ['aborted', 'complete', 'killed'].includes(past?.status) &&
    Date.parse(past.completedAt) >= Date.parse(gate.createdAt) ? 'ended' : null;
}

export function settledElsewhere(gate, dataDir, engine = gateInEngine(gate)) {
  const { answer, over, cancelled } = engine;
  if (answer) return answer;
  const closeReason = cancelled ? 'stopped' : over || endedMode(dataDir, gate.flowId) === 'new'
    ? 'ended' : followUpClosure(gate, dataDir);
  return closeReason ? { outcome: 'kill', comment: NOBODY_LEFT, resolvedBy: 'system', closeReason } : null;
}

/** A client label alone cannot turn a live decision into an automatic closure. */
export function canCloseQuestion(gate, dataDir, engine, reason) {
  if (engine.answer) return false;
  if (engine.over) return true;
  const record = recordOfRun(dataDir, gate.flowId);
  if (reason === 'ended') {
    return ['failed', 'aborted', 'killed', 'complete'].includes(record?.status) || endedMode(dataDir, gate.flowId) === 'new';
  }
  if (!record) return false;
  // A vanished driver alone is an interruption. A resumed build still needs this answer.
  return record.status === 'aborted' || Boolean(stopRequestFor(dataDir, record)) ||
    lookupBuildCancel(record.flowId)?.cancelled === true;
}
