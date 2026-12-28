/**
 * typed-row.js: what a row of ROADMAP.md says of a feature that has no record yet.
 *
 * A row can be typed by hand. The first build of it makes the record, and from then on the record writes the row, so the
 * record must start with the words, the group and the place of the row.
 */
import { existsSync } from 'node:fs';
import { readDocument } from './key-files.js';
import { extractPhase } from './migrate-roadmap.js';
import { resolveRoadmapPath } from './project-paths.js';
import { parseRoadmap } from './roadmap-parser.js';

/** @returns {{description: string, phase?: string, position: number}|null} null when no row of that code has words */
export function typedRow(cwd, code) {
  const path = resolveRoadmapPath(cwd);
  if (!existsSync(path)) return null;
  const row = parseRoadmap(readDocument(path)).find((entry) => entry.code === code);
  if (!row?.description) return null;
  const phase = extractPhase(row.phaseId);
  return { description: row.description, ...(phase && { phase }), position: row.position };
}
