/**
 * budget-ledger.js — Cumulative iteration budget tracking across sessions.
 *
 * Ledger file: .compose/data/budget-ledger.json
 * Shape: { features: { [featureCode]: { totalIterations, totalActions, totalTimeMs, sessions[] (a loop's one names its `loopType`),
 *   ceiling?: {usd, setBy, setAt}, ceilingRevision?, ceilingChanges?[] } } }
 * The ceiling fields belong to feature-budget.js. An entry without them has no limit set.
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { acquireDirLockSync } from './dir-lock.js';

const LEDGER_FILE = 'budget-ledger.json';

function ledgerPath(composeDir) {
  return path.join(composeDir, 'data', LEDGER_FILE);
}

/**
 * Read the ledger file. Returns empty structure if missing.
 * @param {string} composeDir — path to .compose directory
 */
export function readLedger(composeDir) {
  const filePath = ledgerPath(composeDir);
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') {
      return { features: {} };
    }
    throw err;
  }
}

/**
 * Change one feature's entry. Builds, gsd runs and the server write the same file: one at a time, and a reader sees the old
 * file or the new one, never half of it. A `change` that throws leaves the file as it was.
 * @param {(entry: object) => void} change
 * @returns {object} the entry as saved
 */
export function updateFeatureBudget(composeDir, featureCode, change) {
  const filePath = ledgerPath(composeDir);
  const release = acquireDirLockSync(`${filePath}.lock`);
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    const ledger = readLedger(composeDir);
    const entry = ledger.features[featureCode]
      ??= { totalIterations: 0, totalActions: 0, totalTimeMs: 0, sessions: [] };
    change(entry);
    fs.writeFileSync(tmp, JSON.stringify(ledger, null, 2), 'utf-8');
    fs.renameSync(tmp, filePath);
    return entry;
  } finally {
    fs.rmSync(tmp, { force: true });
    release();
  }
}

/**
 * Record an iteration completion event for a feature.
 * Creates the ledger file if it does not exist.
 *
 * @param {string} composeDir
 * @param {string} featureCode
 * @param {{ iterations: number, actions: number, timeMs: number, loopType?: string }} entry
 */
export function recordIteration(composeDir, featureCode, { iterations = 1, actions = 0, timeMs = 0, loopType } = {}) {
  return updateFeatureBudget(composeDir, featureCode, (feat) => {
    feat.totalIterations += iterations;
    feat.totalActions += actions;
    feat.totalTimeMs += timeMs;
    feat.sessions.push({ recordedAt: new Date().toISOString(), iterations, actions, timeMs, ...(loopType ? { loopType } : {}) });
  });
}

/**
 * Check whether a feature has exceeded its cumulative budget.
 *
 * @param {string} composeDir
 * @param {string} featureCode
 * @param {{ maxTotalIterations?: number, maxTotalActions?: number }} limits
 * @returns {{ exceeded: boolean, reason: string|null, usage: object }}
 */
export function checkCumulativeBudget(composeDir, featureCode, limits = {}) {
  const ledger = readLedger(composeDir);
  const feat = ledger.features[featureCode] ?? { totalIterations: 0, totalActions: 0, totalTimeMs: 0, sessions: [] };

  const usage = {
    totalIterations: feat.totalIterations,
    totalActions: feat.totalActions,
    totalTimeMs: feat.totalTimeMs,
  };

  if (limits.maxTotalIterations != null && feat.totalIterations >= limits.maxTotalIterations) {
    return { exceeded: true, reason: `Cumulative iteration limit reached (${feat.totalIterations}/${limits.maxTotalIterations})`, usage };
  }
  if (limits.maxTotalActions != null && feat.totalActions >= limits.maxTotalActions) {
    return { exceeded: true, reason: `Cumulative action limit reached (${feat.totalActions}/${limits.maxTotalActions})`, usage };
  }

  return { exceeded: false, reason: null, usage };
}

// ===========================================================================
// COMP-GSD-4: cumulative gsd-run usage (tokens + cost). Shares the per-feature
// ledger entry with COMP-BUDGET's iteration tracking, adding two
// back-compatible fields (totalTokens/totalCostUsd; absent on legacy entries
// reads as 0). Wall-clock/dispatch are per-RUN windows enforced by the stratum
// flow budget — NOT cumulative-checked here (design Decision 3).
// ===========================================================================

/**
 * Record a gsd run's token/cost (and informational dispatch/time) usage,
 * sourced from the stratum terminal envelope's budget_state.consumed.
 *
 * @param {string} composeDir — path to .compose directory
 * @param {string} featureCode
 * @param {{ tokens?: number, costUsd?: number, dispatches?: number, timeMs?: number }} usage
 */
export function recordGsdUsage(composeDir, featureCode, { tokens = 0, costUsd = 0, dispatches = 0, timeMs = 0, unknownCostCalls = 0, unknownTokenCalls = 0 } = {}) {
  return updateFeatureBudget(composeDir, featureCode, (feat) => {
    feat.totalTokens = (feat.totalTokens ?? 0) + tokens;
    feat.totalCostUsd = (feat.totalCostUsd ?? 0) + costUsd;
    feat.totalTimeMs = (feat.totalTimeMs ?? 0) + timeMs;
    // Calls whose cost or tokens nobody reported: counted beside the sums, never added to them as 0.
    const unknown = {
      ...(unknownCostCalls ? { unknownCostCalls } : {}),
      ...(unknownTokenCalls ? { unknownTokenCalls } : {}),
    };
    for (const [key, n] of Object.entries(unknown)) feat[key] = (feat[key] ?? 0) + n;
    feat.sessions.push({ recordedAt: new Date().toISOString(), kind: 'gsd', tokens, costUsd, dispatches, timeMs, ...unknown });
  });
}

/**
 * Check whether a feature has exceeded its cumulative gsd token/cost ceiling.
 * Cumulative tokens/cost persist across sessions (a hard ceiling that blocks
 * resume); per-run wall-clock/dispatch reset each run, so they are not checked.
 *
 * @param {string} composeDir
 * @param {string} featureCode
 * @param {{ maxTotalTokens?: number, maxTotalCostUsd?: number }} limits
 * @returns {{ exceeded: boolean, reason: string|null, usage: object }}
 */
export function checkGsdCumulativeBudget(composeDir, featureCode, limits = {}) {
  const ledger = readLedger(composeDir);
  const feat = ledger.features[featureCode] ?? {};
  const usage = {
    totalTokens: feat.totalTokens ?? 0,
    totalCostUsd: feat.totalCostUsd ?? 0,
    ...(feat.unknownCostCalls ? { unknownCostCalls: feat.unknownCostCalls } : {}),
    ...(feat.unknownTokenCalls ? { unknownTokenCalls: feat.unknownTokenCalls } : {}),
  };

  if (limits.maxTotalTokens != null && usage.totalTokens >= limits.maxTotalTokens) {
    return { exceeded: true, reason: `Cumulative token ceiling reached (${usage.totalTokens}/${limits.maxTotalTokens})`, usage };
  }
  if (limits.maxTotalCostUsd != null && usage.totalCostUsd >= limits.maxTotalCostUsd) {
    return { exceeded: true, reason: `Cumulative cost ceiling reached ($${usage.totalCostUsd.toFixed(4)}/$${Number(limits.maxTotalCostUsd).toFixed(4)})`, usage };
  }

  return { exceeded: false, reason: null, usage };
}

/**
 * Clear the cumulative gsd usage for a feature (the `--reset-budget` path).
 * Preserves COMP-BUDGET iteration fields; zeroes only the gsd token/cost
 * counters and drops gsd sessions. No-op when the feature has no ledger entry.
 *
 * @param {string} composeDir
 * @param {string} featureCode
 */
export function resetGsdUsage(composeDir, featureCode) {
  if (!readLedger(composeDir).features[featureCode]) return;
  updateFeatureBudget(composeDir, featureCode, (feat) => {
    feat.totalTokens = 0;
    feat.totalCostUsd = 0;
    delete feat.unknownCostCalls;
    delete feat.unknownTokenCalls;
    if (Array.isArray(feat.sessions)) feat.sessions = feat.sessions.filter((s) => s.kind !== 'gsd');
  });
}

/**
 * Rounds one kind of loop has run. Sessions recorded before loops named their kind are not guessed: beside named ones the
 * number is "at least", and with nothing else it is unknown.
 * @returns {{ used: number|null, state: 'complete'|'at_least'|'unknown' }}
 */
function roundsOf(feat, loopType) {
  const sum = (rows) => rows.reduce((n, row) => n + (row.iterations ?? 0), 0);
  const loops = (feat.sessions ?? []).filter((session) => session.kind !== 'gsd');
  const used = sum(loops.filter((session) => session.loopType === loopType));
  const unnamed = feat.totalIterations - sum(loops.filter((session) => session.loopType));
  if (unnamed <= 0) return { used, state: 'complete' };
  return used > 0 ? { used, state: 'at_least' } : { used: null, state: 'unknown' };
}

/**
 * Read a snapshot budget response for a feature without throwing on quota.
 * Used by GET /api/lifecycle/budget.
 *
 * The limit of a loop kind (`maxTotal`) is checked against the rounds of the
 * whole feature, so `per_loop_type[lt].usedIterations` and `remaining` are
 * feature-wide. What this kind alone has run is `per_loop_type[lt].rounds`.
 *
 * @param {string} composeDir
 * @param {string} featureCode
 * @param {object} [settings] — compose settings object (may be undefined)
 * @returns {{ featureCode, feature_total, per_loop_type, computed_at }}
 */
export function readBudget(composeDir, featureCode, settings) {
  const ledger = readLedger(composeDir);
  const feat = ledger.features[featureCode] ?? {
    totalIterations: 0,
    totalActions: 0,
    totalTimeMs: 0,
  };

  const feature_total = {
    usedIterations: feat.totalIterations,
    usedActions: feat.totalActions,
    totalTimeMs: feat.totalTimeMs,
  };

  const loopTypes = ['review', 'coverage'];
  const per_loop_type = {};
  for (const lt of loopTypes) {
    const maxTotal = settings?.iterations?.[lt]?.maxTotal ?? null;
    const usedIterations = feature_total.usedIterations; // what the limit is checked against
    const remaining = maxTotal != null ? Math.max(0, maxTotal - usedIterations) : null;
    per_loop_type[lt] = { usedIterations, maxTotal, remaining, rounds: roundsOf(feat, lt) };
  }

  return {
    featureCode,
    feature_total,
    per_loop_type,
    computed_at: new Date().toISOString(),
  };
}
