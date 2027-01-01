/**
 * build-history.js — COMP-COCKPIT-3 run history (past builds).
 *
 * Append-only log of terminal build records at <dataDir>/build-history.jsonl.
 * Written once per build, after the COMP-HEALTH gate resolves the final
 * buildStatus (lib/build.js), assembled from the in-memory build context for
 * that run — NEVER re-read from active-build.json, which is last-writer-wins
 * across concurrent builds (see project_compose_idempotency_gaps).
 *
 * Sync I/O is intentional and matches BuildStreamWriter — records are small
 * and the CLI is I/O-bound on agent calls. Writes must never break the build,
 * so appendBuildHistory swallows its own errors.
 */
import { mkdirSync, appendFileSync, readFileSync } from 'node:fs';
import { learningBuild } from './learning-build.js';
import { stepMeasures } from './build-step-measures.js';
import { scopedProtection } from './build-identity.js';
import { recordOfRun } from './build-record.js';
import { hideInFailures } from './mask-secrets.js';
import { basename, join } from 'node:path';

const FILE = 'build-history.jsonl';

/** The workflow a record of a run was started from ("pipelines/<name>.stratum.yaml"), or undefined. */
export const workflowOfRecord = (record) => (typeof record?.specPath === 'string'
  ? basename(record.specPath).replace(/\.stratum\.ya?ml$/, '') || undefined : undefined);

/**
 * What the build ran, for a later "Start again": its workflow, and its agents where they are not the usual ones. It is read from
 * the record of the very same run, or from what was remembered of it when that record is gone.
 */
function whatItRan(dataDir, { flowId, workflow }) {
  if (!flowId || workflow) return {};
  const remembered = () => {
    try { return JSON.parse(readFileSync(join(dataDir, 'unfinished-runs', `${encodeURIComponent(flowId)}.json`), 'utf-8')); } catch { return null; }
  };
  const record = [recordOfRun(dataDir, flowId), remembered()]
    .find((found) => found?.flowId === flowId && found.specPath);
  if (!record) {
    console.warn('[build-history] WARNING: no record says which workflow this build ran. It cannot be started again from the page.');
    return {};
  }
  const { implementerAgent, reviewerAgent } = record;
  return { workflow: workflowOfRecord(record),
    ...(implementerAgent && reviewerAgent && (implementerAgent !== 'claude' || reviewerAgent !== 'codex')
      && { implementer: implementerAgent, reviewer: reviewerAgent }) };
}

/**
 * Append a single build record as one JSON line. Never throws.
 * @param {string} dataDir  .compose/data directory
 * @param {object} record   terminal build record
 */
export function appendBuildHistory(dataDir, record) {
  try {
    mkdirSync(dataDir, { recursive: true });
    const learning = learningBuild(dataDir,record);
    appendFileSync(join(dataDir, FILE), JSON.stringify({ ...record, ...whatItRan(dataDir, record), ...scopedProtection(record), learning }, hideInFailures) + '\n');
  } catch (err) {
    // History must not break the build path, but a lost record is said.
    console.warn(`[build-history] WARNING: the record of ${record?.featureCode ?? 'this build'} could not be written `
      + `(${err?.code || err?.message}): it is missing from the past builds`);
  }
}

/** The record of a build that failed before any step ran. Nothing was measured, so its cost is null (unknown), never 0. */
export function startThatDied({ featureCode, mode, workflow, implementer, reviewer, task, retryOf, startRequest, startedAt, error }) {
  const completedAt = new Date().toISOString();
  return {
    featureCode, flowId: null, mode, ...(workflow ? { workflow } : {}),
    ...(implementer ? { implementer } : {}), ...(reviewer ? { reviewer } : {}), ...(retryOf ? { retryOf } : {}), ...(startRequest ? { startRequest } : {}), task, status: 'failed', startedAt, completedAt,
    durationMs: Date.parse(completedAt) - Date.parse(startedAt), cost_usd: null, stepCount: 0,
    failureReason: error?.message ?? 'The build could not start', steps: [],
  };
}

/**
 * Read build records, most-recent-first, bounded by limit. Missing file → [].
 * Malformed lines are skipped. A file that exists but cannot be read logs a WARNING
 * and throws (`Error.code` = the fs code); it is never reported as an empty history.
 * @param {string} dataDir
 * @param {object} [opts]
 * @param {number} [opts.limit=50]
 * @returns {object[]}
 */
export const readBuildHistory = (dataDir, opts) => readBuildRecords(dataDir, opts).builds;

/** A completed build leaves the active records when another feature starts.
 * Look up its run only on a failed start, without copying costs or its id. */
export function priorRunOf(dataDir, featureCode, mode) {
  try {
    return readBuildHistory(dataDir, { limit: Infinity })
      .find(row => row.featureCode === featureCode && row.mode === mode && row.flowId)?.flowId;
  } catch {
    // readBuildRecords already warned. A missing link must not hide the
    // failed attempt or replace the original error.
    return undefined;
  }
}

/** The same read with the number of lines that hold no record any more: `{ builds, damaged }`. */
export function readBuildRecords(dataDir, { limit = 50 } = {}) {
  const path = join(dataDir, FILE);
  let content;
  try {
    content = readFileSync(path, 'utf-8');
  } catch (err) {
    if (err?.code === 'ENOENT') return { builds: [], damaged: 0 }; // missing is an empty history; any other fault (EACCES on a parent, EISDIR) is a source error
    // A present-but-unreadable file is not an empty history: say what was lost and let the caller see the fault.
    // The message carries the fs code only, never the absolute path.
    const code = err?.code || 'unknown error';
    console.warn(`[build-history] build-history.jsonl unreadable (${code}): build records are unavailable`);
    throw Object.assign(new Error(`build history unreadable (${code})`), { code });
  }
  const records = [];
  let damaged = 0;
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed);
      if (isBuildRecord(row)) records.push(row);
      else damaged += 1;
    } catch {
      damaged += 1;
    }
  }
  if (damaged) console.warn(`[build-history] ${damaged} damaged line(s) in build-history.jsonl skipped: those builds are not in the answer`);
  records.reverse(); // most-recent-first
  return { builds: records.slice(0, Math.max(0, limit)), damaged };
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string';
const textList = value => Array.isArray(value) && value.every(isText);
const optionalText = (row, keys) => keys.every(key => row[key] == null || isText(row[key]));

/** Keep partial records readable, but never feed a non-record or a broken detail list to history consumers. */
function isBuildRecord(row) {
  if (!isObject(row) || !isText(row.featureCode) || !row.featureCode.trim()) return false;
  if (!optionalText(row, ['status', 'mode', 'flowId', 'startedAt', 'completedAt', 'failureReason', 'roadmapNote'])) return false;
  if (row.steps != null && (!Array.isArray(row.steps) || !row.steps.every(step =>
    isObject(step) && optionalText(step, ['id', 'status', 'agent', 'summary'])))) return false;
  if (row.completionHeld != null && typeof row.completionHeld !== 'boolean') return false;
  if (row.endNotes != null && !textList(row.endNotes)) return false;
  if (row.uncommittedFiles != null && !textList(row.uncommittedFiles)) return false;
  if (row.uncommittedRecords != null && !textList(row.uncommittedRecords)) return false;
  return row.uncommittedOf == null ||
    (isObject(row.uncommittedOf) && Object.values(row.uncommittedOf).every(textList));
}

/**
 * Map a stepHistory outcome to the UI step status vocabulary.
 * Single source of truth shared by syncStepHistory (active-build.json)
 * and projectHistorySteps (build-history.jsonl) so the two surfaces
 * can never drift.
 * @param {string|undefined} outcome
 * @returns {string}
 */
export function stepOutcomeToStatus(outcome) {
  return outcome === 'complete' ? 'done'
       : outcome === 'failed' ? 'failed'
       : outcome === 'approve' ? 'done'
       : outcome === 'revise' ? 'revised'
       : outcome === 'kill' ? 'killed'
       : outcome ?? 'done';
}

/**
 * A step that was done and then asked for again at once did not pass its check: the engine gives a step out twice in a row
 * for no other reason. The agent's own answer said "done", so nothing else in the list tells it.
 * @param {Array<{id: string, status: string}>} steps in the order they ran
 */
export function markRetried(steps) {
  return steps.map((step, i) => (step.status === 'done' && step.id && steps[i + 1]?.id === step.id ? { ...step, status: 'retried' } : step));
}

/**
 * Project the in-memory stepHistory into the compact per-step shape stored
 * on build-history records (COMP-MOBILE-1-1). Deliberately smaller than the
 * active-build.json step objects: summary is kept only for failed steps so
 * JSONL lines stay bounded.
 * @param {object[]} stepHistory
 * @returns {Array<{id: string, status: string, agent: string|null, durationMs: number|null, summary?: string, cost_usd?: number, usd_source?: string, tokens?: number, retries?: number, violationCount?: number}>}
 */
export function projectHistorySteps(stepHistory) {
  if (!Array.isArray(stepHistory)) return [];
  return markRetried(stepHistory.map(h => {
    const status = stepOutcomeToStatus(h?.outcome);
    const step = {
      id: h?.stepId ?? null,
      status,
      agent: h?.agent ?? null,
      durationMs: h?.durationMs ?? null,
      ...stepMeasures(h),
    };
    if (status === 'failed' && h?.summary) step.summary = h.summary;
    return step;
  }));
}

/**
 * The steps of a failed build, with the one it failed in and what that step said. The runner writes a step down only once
 * its agent has answered, so the step an error came out of is missing, and one the engine turned down reads as done.
 * @param {object[]} stepHistory
 * @param {{stepId: string, agent?: string, startedAt?: number, before: number}|null} current the last step that was
 *   started; `before` is the length of `stepHistory` at that moment
 * @param {string|null} reason why the build failed
 */
export function stepsOfFailedBuild(stepHistory, current, reason) {
  const steps = projectHistorySteps(stepHistory);
  const last = steps.at(-1);
  if (!current?.stepId || last?.status === 'failed') return steps;
  if (steps.length <= current.before) {
    const durationMs = current.startedAt ? Date.now() - current.startedAt : null;
    return [...steps, { id: current.stepId, status: 'failed', agent: current.agent ?? null, durationMs, summary: reason }];
  }
  if (last.id !== current.stepId) return steps;
  const said = stepHistory.at(-1)?.summary;
  return [...steps.slice(0, -1),
    { ...last, status: 'failed', summary: said && said !== reason ? `${reason}\nThe step itself said: ${said}` : reason }];
}

/** Every step of a run by its full name ("part/check"), in the order of the workflow. */
function flatSteps(steps, prefix = '') {
  return Object.entries(steps ?? {}).flatMap(([id, state]) => (state?.sub?.steps
    ? flatSteps(state.sub.steps, `${prefix}${id}/`) : [[`${prefix}${id}`, state]]));
}

/**
 * The steps of a build at its end: those this program handed out, and between them, in the order of the workflow, those the
 * engine ran itself (a command, a value). Of the latter nothing passes through here, only the engine's own record tells them.
 * @param {object[]} stepHistory
 * @param {Record<string, object>|null} engineSteps `steps` of the engine's audit, null when it could not be read
 * @param {{failed?: boolean, current?: object|null, reason?: string|null}} [end] of a failed build: see stepsOfFailedBuild
 */
export function stepsOfBuild(stepHistory, engineSteps, { failed = false, current = null, reason = null } = {}) {
  const all = flatSteps(engineSteps);
  const known = new Set([...(stepHistory ?? []).map((step) => step?.stepId), current?.stepId]);
  const own = all.filter(([id, state]) => !known.has(id) && ['succeeded', 'failed'].includes(state?.status)
    && !state.fanout && !state.dispatchToken && !state.acceptedDispatchToken);
  const failedOwn = failed && own.some(([, state]) => state.status === 'failed');
  // The build can end after its last agent step: an approval turned down, a commit refused. That step did its work.
  const accepted = all.some(([id, state]) => id === current?.stepId && state?.status === 'succeeded');
  const steps = failed && !failedOwn && !accepted ? stepsOfFailedBuild(stepHistory, current, reason) : projectHistorySteps(stepHistory);
  const place = new Map(all.map(([id], i) => [id, i]));
  for (const [id, state] of own) {
    const row = { id, status: state.status === 'failed' ? 'failed' : 'done', agent: null, durationMs: null };
    if (row.status === 'failed' && reason) row.summary = reason;
    steps.splice(steps.findLastIndex((step) => place.get(step.id) < place.get(id)) + 1, 0, row);
  }
  return steps;
}

/** How many steps ran, or null: none is known and the engine could not be asked. */
export const stepCountOf = (steps, engineSteps) => (steps.length > 0 || engineSteps ? steps.length : null);

// A history retry authorizes a new attempt for ONE terminal build. A timestamp
// is required even for old records that predate flow IDs.
export function reviewedRetry(dataDir, { featureCode, mode, retryOf, resume, description }) {
  if (!['feature', 'bug'].includes(mode) || resume || description ||
      typeof featureCode !== 'string' || !featureCode.trim() ||
      typeof retryOf?.completedAt !== 'string' || !Number.isFinite(Date.parse(retryOf.completedAt))) return null;
  const rows = readBuildHistory(dataDir, { limit: Infinity }).filter(row => row?.featureCode === featureCode);
  const latest = rows[0];
  if (!latest || latest.mode !== mode || !['failed', 'aborted'].includes(latest.status)) return null;
  const matches = row => row.completedAt === retryOf.completedAt && (row.flowId ?? null) === retryOf.flowId;
  if (!matches(latest) || rows.slice(1).some(matches)) return null;
  return { completedAt: latest.completedAt, flowId: latest.flowId ?? null };
}

/** The record of the attempt a retry names, or null. `task` is missing in records from before it was kept. */
export function retriedAttempt(dataDir, featureCode, { completedAt, flowId }) {
  return readBuildHistory(dataDir, { limit: Infinity })
    .find(row => row?.featureCode === featureCode && row.completedAt === completedAt && (row.flowId ?? null) === (flowId ?? null)) ?? null;
}
