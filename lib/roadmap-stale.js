/**
 * roadmap-stale.js: the rows of a generated ROADMAP.md whose status is not that of the record (C9-G12-8).
 *
 * A status edit writes the record first and the roadmap second. A stop between the two leaves the row behind.
 * The roundtrip check cannot see it: it compares the text the NEXT write would make, not the text on the disk.
 */
import { existsSync } from 'node:fs';
import { listFeatures } from './feature-json.js';
import { readDocument } from './key-files.js';
import { loadExternalPrefixes, loadFeaturesDir, resolveRoadmapPath } from './project-paths.js';
import { isNarrativeOwned } from './roadmap-config.js';
import { parseRoadmap, parseStatusToken, splitRoadmapCells } from './roadmap-parser.js';
import { headingFeature } from './roadmap-heading.js';
import { preserveRoadmap } from './roadmap-reader/legacy-access.js';

/** Changes the status words of these rows and nothing else in the file. */
export const STALE_ROWS_REPAIR = 'compose validate --fix --apply --fix-class=roadmap_status_rewrite';

const word = (status) => String(status ?? '').trim().toUpperCase();

// Labels survive a reordered list. Within a repeated label use the item's
// printed number, or occurrence order if the rows have no distinct numbers.
function itemsMatch(rows, items, status, lines) {
  const groups = new Map();
  for (const item of items) {
    const label = String(item.description ?? '').replace(/\*\*/g, '').trim();
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(item);
  }
  for (const row of rows) {
    const candidates = groups.get(row.description);
    if (!candidates?.length) return false;
    const number = splitRoadmapCells(lines[row.line - 1])[0];
    const index = candidates.findIndex(item => String(item.position) === number);
    const [item] = candidates.splice(Math.max(0, index), 1);
    if (word(item.status ?? status) !== word(row.status)) return false;
  }
  return true;
}

/**
 * Reads only. A roadmap the records do not make (hand-written, enrolled, combined) has no stale rows, and the status of
 * an item of another project is not ours to judge.
 * @param {string} cwd project root
 * @returns {{code: string, row?: string, record?: string, reason?: string, count?: number, expected?: number}[]}
 */
export function staleRoadmapRows(cwd) {
  const path = resolveRoadmapPath(cwd);
  if (!existsSync(path) || isNarrativeOwned(cwd) || preserveRoadmap(cwd)) return [];
  const foreign = loadExternalPrefixes(cwd);
  const byCode = new Map();
  const headings = new Map();
  const onHeading = (title, status) => {
    const code = headingFeature(title);
    if (!code || !status) return;
    if (!headings.has(code)) headings.set(code, []);
    headings.get(code).push(status);
  };
  const text = readDocument(path);
  const lines = text.split('\n');
  for (const row of parseRoadmap(text, { onHeading, sourceLines: true })) {
    if (!byCode.has(row.code)) byCode.set(row.code, []);
    byCode.get(row.code).push(row);
  }

  const issues = [];
  for (const feature of listFeatures(cwd, loadFeaturesDir(cwd), () => {})) {
    const { code, status, items } = feature;
    if (!status || foreign.some(prefix => code.startsWith(prefix))) continue;
    // A heading is an alternative to a single row, never another copy of
    // one and never a substitute for the individual rows of a group.
    const heading = !items?.length && !byCode.has(code) && headings.get(code);
    const records = byCode.get(code) ?? [];
    const rows = heading || records.map(row => word(row.status));
    if (!items?.length && !heading) {
      for (const value of headings.get(code) ?? []) {
        if (value !== word(status)) issues.push(statusIssue(code, value, word(status), true));
      }
    }
    const planned = items?.length ? items.map(item => word(item.status ?? status)) : [word(status)];
    if (rows.length !== planned.length) {
      const reason = rows.length < planned.length ? 'missing' : 'duplicate';
      issues.push({ code, reason, count: rows.length, expected: planned.length });
      // A repeated row can also be out of date. Keep the actual status pair
      // available to readers that handle status repairs separately.
      if (!items?.length && rows.length && rows[0] !== planned[0]) {
        issues.push(statusIssue(code, rows[0], planned[0], heading));
      }
    } else if (items?.length) {
      if (!itemsMatch(records, items, status, lines)) issues.push({ code, reason: 'items' });
    } else if (rows[0] !== planned[0]) {
      issues.push(statusIssue(code, rows[0], planned[0], heading));
    }
  }
  return issues;
}

function statusIssue(code, row, record, heading) {
  if (heading) return { code, row, record, reason: 'heading' };
  if (!parseStatusToken(row)) return { code, row, record, reason: 'invalid' };
  return { code, row, record };
}
