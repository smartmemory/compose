/**
 * roadmap-differences.js: how many items the roadmap file and the records disagree on, for the one line on Monitor of a project
 * whose Monitor is about live work (server/efforts-routes.js). The full list stands in Review and in `compose roadmap check`.
 *
 * The page asks every few seconds and a comparison reads every record, so an answer is kept for a short while. A changed roadmap
 * file is compared at once.
 */
import { statSync } from 'node:fs';
import { resolveRoadmapPath } from './project-paths.js';
import { staleRoadmapRows } from './roadmap-stale.js';

const KEEP_MS = 30_000;
const SHOWN = 3;
const kept = new Map();

const changedAt = (path) => statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? null;

function compare(root) {
  const issues = staleRoadmapRows(root);
  const count = new Set(issues.map((issue) => issue.code)).size;
  if (!count) return null;
  // Only a pair of statuses can be said in one line. A missing or doubled row is counted, and Review explains it.
  const pairs = issues.filter((issue) => issue.row && issue.record);
  return { count, rows: pairs.slice(0, SHOWN).map(({ code, row, record }) => ({ code, row, record })) };
}

/**
 * @param {string} root the project
 * @returns {{count: number, rows: {code: string, row: string, record: string}[]} | null} null when nothing differs; throws when it
 *   cannot be compared
 */
export function roadmapDifferences(root, now = Date.now()) {
  const mtime = changedAt(resolveRoadmapPath(root));
  const last = kept.get(root);
  if (last && last.mtime === mtime && now - last.at < KEEP_MS) return last.answer;
  const answer = compare(root);
  kept.set(root, { mtime, at: now, answer });
  return answer;
}
