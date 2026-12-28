/**
 * status-source.js — COMP-STATUS-SOURCE-READERS-1: one place every status READER asks "what is this feature's status".
 *
 * Under roadmap.status_source=narrative (the default) on a narrative-owned workspace, the ROADMAP.md text status wins
 * over feature.json; under 'record' (or a workspace that is not narrative-owned) feature.json wins. Readers compute,
 * they never write: no timer, no file rewrite. The text read is cached per ROADMAP.md (path, mtime, size).
 */
import { existsSync, statSync } from 'node:fs';

import { isNarrativeOwned, statusSource } from './roadmap-config.js';
import { readNarrativeRoadmap } from './roadmap-narrative-read.js';
import { resolveRoadmapPath } from './project-paths.js';
import { readDocument } from './key-files.js';

const _cache = new Map(); // roadmap path -> { key, map }

/**
 * code -> canonical status word from the ROADMAP.md text; empty when the workspace is not narrative-owned,
 * status_source is 'record', or the roadmap is unreadable (one WARNING for the last).
 * @param {string} cwd
 * @returns {Map<string,string>}
 */
export function narrativeStatusMap(cwd) {
  const empty = new Map();
  if (!cwd || !isNarrativeOwned(cwd) || statusSource(cwd) !== 'narrative') return empty;
  const p = resolveRoadmapPath(cwd);
  if (!existsSync(p)) return empty;
  try {
    const st = statSync(p);
    const key = `${st.mtimeMs}:${st.size}`;
    const hit = _cache.get(p);
    if (hit && hit.key === key) return hit.map;
    const read = readNarrativeRoadmap(readDocument(p));
    const map = new Map();
    for (const e of [...read.sections, ...read.lists]) if (e.status && !map.has(e.code)) map.set(e.code, e.status);
    _cache.set(p, { key, map });
    return map;
  } catch (e) {
    console.warn(`compose: status_source=narrative but ${p} is unreadable (${e.message}); readers use feature.json status`);
    return empty;
  }
}

/**
 * @param {string} cwd workspace root
 * @param {string} code feature code
 * @param {string|null|undefined} recordStatus the feature.json status
 * @returns {string|null|undefined} the roadmap text status when it governs and has this code, else recordStatus
 */
export function effectiveFeatureStatus(cwd, code, recordStatus) {
  return narrativeStatusMap(cwd).get(code) || recordStatus;
}
