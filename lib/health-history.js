/**
 * health-history.js — COMP-HEALTH: Score history persistence (item 120).
 *
 * Appends health score records to .compose/data/health-scores.json.
 * Provides read and trend APIs for UI and gate integration.
 */

import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { acquireDirLockSync } from './dir-lock.js';
import { replaceFile } from './replace-file.js';

/**
 * Path to health-scores.json for a given project root.
 * @param {string} cwd  Project root (must contain .compose/)
 * @returns {string}
 */
function historyPath(cwd) {
  return join(cwd, '.compose', 'data', 'health-scores.json');
}

/**
 * Only a missing file is an empty history. Never save over a file we cannot read.
 * @param {string} cwd
 * @returns {Array<object>}
 */
function _load(cwd) {
  const p = historyPath(cwd);
  try {
    const entries = JSON.parse(readFileSync(p, 'utf-8'));
    if (!Array.isArray(entries)) throw new Error('expected a list of scores');
    return entries;
  } catch (cause) {
    if (cause.code === 'ENOENT') return [];
    throw new Error(`Cannot read health score history at ${p}. The file was left unchanged.`, { cause });
  }
}

/**
 * Persist the full history array to disk (replaced whole, so a crash leaves the old one).
 * @param {string} cwd
 * @param {Array<object>} entries
 */
function _save(cwd, entries) {
  const p = historyPath(cwd);
  mkdirSync(join(cwd, '.compose', 'data'), { recursive: true });
  replaceFile(p, JSON.stringify(entries, null, 2));
}

/**
 * Record a health score entry for a feature.
 *
 * @param {string} cwd
 * @param {object} entry
 * @param {string} entry.featureCode    Feature code (e.g. 'FEAT-1')
 * @param {string} [entry.phase]        Build phase at scoring time
 * @param {number} entry.score          Composite score 0-100
 * @param {object} entry.breakdown      Per-dimension scores
 * @param {string} [entry.timestamp]    ISO timestamp (default: now)
 */
export function recordScore(cwd, { featureCode, phase = null, score, breakdown = {}, timestamp = null }) {
  const release = acquireDirLockSync(`${historyPath(cwd)}.lock`); // two builds may score at the same moment
  try {
    const entries = _load(cwd);
    entries.push({
      featureCode,
      phase,
      score,
      breakdown,
      timestamp: timestamp ?? new Date().toISOString(),
    });
    _save(cwd, entries);
  } finally { release(); }
}

/**
 * Read all history entries for a feature, sorted chronologically (oldest first).
 *
 * @param {string} cwd
 * @param {string} featureCode
 * @returns {Array<object>}
 */
export function readHistory(cwd, featureCode) {
  const all = _load(cwd);
  return all
    .filter(e => e?.featureCode === featureCode)
    .sort((a, b) => {
      const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
      const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
      return ta - tb;
    });
}

/**
 * Compute the trend for a feature based on its two most recent scores.
 *
 * @param {string} cwd
 * @param {string} featureCode
 * @returns {{ latest: object|null, previous: object|null, delta: number|null, direction: 'improving'|'declining'|'stable'|null }}
 */
export function getTrend(cwd, featureCode) {
  // Earlier builds scored a failure before noticing that no quality verdict was possible.
  // Preserve the evidence on disk, but do not compare it to a completed build.
  const history = readHistory(cwd, featureCode).filter(row =>
    !['failed', 'killed', 'aborted', 'cancelled'].includes(row.phase) && Number.isFinite(row.score));
  if (history.length === 0) {
    return { latest: null, previous: null, delta: null, direction: null };
  }
  if (history.length === 1) {
    return { latest: history[0], previous: null, delta: null, direction: null };
  }

  const latest   = history[history.length - 1];
  const previous = history[history.length - 2];
  const delta    = latest.score - previous.score;

  let direction;
  if (delta > 1) {
    direction = 'improving';
  } else if (delta < -1) {
    direction = 'declining';
  } else {
    direction = 'stable';
  }

  return { latest, previous, delta, direction };
}
