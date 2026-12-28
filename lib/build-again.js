/**
 * build-again.js: what a build ran, so that "Start again", "Retry" and "Go on" run the same and never another workflow.
 *
 * The history row of a build names its workflow (build-history.js writes it down). A start of the page that died before its run
 * began has no run to read it from: its receipt has it. When neither says it, nothing is started: the standard workflow in its
 * place would be other work than the person asked for.
 */
import { existsSync } from 'node:fs';
import { resolveTemplatePath } from './build.js';
import { readBuildHistory, workflowOfRecord } from './build-history.js';
import { recordOfFeature } from './build-record.js';
import { PAUSE_CHANGED, pausedHere } from './build-limit.js';
import { firstAttempt } from './build-start-receipts.js';

/** What a feature or a bug runs when nobody picks a workflow. */
export const STANDARD = { feature: 'build', bug: 'bug-fix' };

export const WORKFLOW_UNKNOWN = 'Compose has no record of the workflow this build ran, so it cannot be started again from here. '
  + 'Nothing was started. Open the work item and start a new build there.';
const gone = (name) => `The workflow ${name} is no longer in this project, so this build cannot be started again. Nothing was started. `
  + 'Save the workflow under that name again, or open the work item and start a new build there.';

/** The history row with the workflow it ran, where a record says so. */
export function withWorkflow(row, root) {
  if (row?.workflow || !row) return row;
  if (row.mode === 'bug') return { ...row, workflow: STANDARD.bug }; // the only one a bug can run
  if (!row.startRequest) return row;
  try {
    const workflow = firstAttempt(root, row.startRequest)?.workflow;
    return workflow ? { ...row, workflow } : row;
  } catch (error) {
    console.warn(`[build] WARNING: the receipt of a past build could not be read, its workflow is not known: ${error.message}`);
    return row;
  }
}

/** The options of a start that runs `workflow`. The standard one of a feature is not named: naming it would skip its sizing. */
export function workflowOptions(mode, workflow = STANDARD[mode]) {
  return workflow === STANDARD.feature && mode !== 'bug' ? {} : { template: workflow };
}

/** The same workflow and agents as the build of this row, or `{ error }` in words. */
function sameAs(row, root) {
  const { workflow, implementer, reviewer, mode } = withWorkflow(row, root);
  if (!workflow) return { error: WORKFLOW_UNKNOWN };
  if (workflow !== STANDARD[mode] && !existsSync(resolveTemplatePath(workflow, root))) return { error: gone(workflow) };
  return { workflow, options: { ...workflowOptions(mode, workflow), ...(implementer && { implementer }), ...(reviewer && { reviewer }) } };
}

/** The attempt a retry names (already checked by `reviewedRetry`): its workflow and agents. The task is read by the build itself. */
export function retrySame(dataDir, root, { featureCode, retryOf }) {
  const row = readBuildHistory(dataDir, { limit: Infinity }).find((r) => r?.featureCode === featureCode
    && r.completedAt === retryOf.completedAt && (r.flowId ?? null) === (retryOf.flowId ?? null));
  return sameAs(row, root);
}

/** A new run of a past build, from the beginning: same workflow, same task, same agents. */
export function startSame(dataDir, root, { featureCode, mode, again }) {
  const rows = again?.flowId ? readBuildHistory(dataDir, { limit: Infinity }).filter((r) => r?.featureCode === featureCode
    && r.mode === mode && r.flowId === again.flowId && r.completedAt === again.completedAt) : [];
  if (rows.length !== 1) return { error: 'This build is not in the list of past builds any more. Nothing was started. Refresh the page and look again.' };
  const same = sameAs(rows[0], root);
  // `fresh`: without it an unfinished run of the same work would be continued instead.
  return same.error ? same : { ...same, options: { ...same.options, description: rows[0].task ?? '', fresh: true } };
}

/** The build that stopped and goes on: the workflow of its own record. */
export function goOnSame(dataDir, root, { featureCode, mode, expectedFlowId }) {
  const active = recordOfFeature(dataDir, featureCode);
  if (!pausedHere(active, mode, expectedFlowId)) return { error: PAUSE_CHANGED };
  const same = sameAs({ mode, workflow: workflowOfRecord(active) }, root);
  if (same.error) return same;
  return { ...same, options: { ...same.options, resume: true, resumeFlowId: expectedFlowId, expectedFlowId } };
}
