/**
 * build-all-plan.js: which features "Build all" builds, in which order, and which it leaves out and why.
 *
 * Read-only. The page asks for it before its question and `runBuildAll` builds from the same answer. An ordinary roadmap is
 * read from its table, as before, and from its `### CODE — title` sections. With both, the table comes first and a section that
 * only details a row of the table adds nothing. An enrolled roadmap is read through its own reader, because its file is no longer the truth.
 */
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';

import { buildDag, topoSort } from './build-dag.js';
import { readFeature } from './feature-json.js';
import { readDocument } from './key-files.js';
import { resolveFeaturesPath, resolveRoadmapPath } from './project-paths.js';
import { liveRecordsConfig } from './roadmap-live-records.js';
import { filterBuildable, parseRoadmap } from './roadmap-parser.js';
import { localPrerequisite } from './roadmap-prerequisite.js';
import { capture } from './roadmap-reader/snapshot.js';
import { buildRoadmapRecords } from './roadmap-records-build.js';

/** Said when the roadmap names no feature at all, done ones included. */
export const NO_FEATURES = 'No feature was found on the roadmap. Give each one a row with its code in a table, or a section "### CODE-1 — Title".';

/** Why a status keeps a feature out of the sweep, in plain words. */
const WHY = {
  COMPLETE: 'already done',
  SUPERSEDED: 'replaced by something else',
  PARKED: 'parked',
  KILLED: 'dropped',
  BLOCKED: 'blocked',
};

/**
 * @typedef {{ code: string, title: string, status: string, waitsFor?: string[] }} PlannedBuild
 * @typedef {{ code: string, title: string, status: string, why: string }} LeftOut
 */

// 1. The rows of the roadmap

const isEnrolled = (cwd) => existsSync(join(cwd, '.compose', 'roadmap-portfolio.json'));

/** The rows of an enrolled roadmap, in its order. `needs` holds the codes a row names as its prerequisites. */
function enrolledRows(cwd) {
  const { features, project } = capture(cwd).data;
  const own = features.filter((row) => (!project || row.project === project) && (row.itemLevel ?? 'feature') === 'feature');
  const codes = new Map(features.map((row) => [row.id, row.code]));
  return own.map((row) => ({
    code: row.code,
    description: row.title ?? '',
    status: row.status,
    phaseId: row.parent,
    needs: (row.depends_on ?? []).map((id) => codes.get(id) ?? id),
  }));
}

/** The rows of a roadmap written as `### CODE — title` sections. `capture` reads those, with their state and prerequisites. */
function sectionRows(cwd) {
  if (!liveRecordsConfig(cwd)) return plainSectionRows(cwd);
  let features;
  try {
    ({ features } = capture(cwd).data);
  } catch (error) {
    // The reader refuses a roadmap without a feature. Here that is an answer, not a failure.
    if (error?.message !== 'No readable features') throw error;
    return [];
  }
  const codes = new Map(features.map((row) => [row.id, row.code ?? row.id]));
  // A row of a table and a loose feature record are not sections.
  return features.filter((row) => (row.itemLevel ?? 'feature') === 'feature' && row.source?.line && !row.source.table).map((row) => ({
    code: row.code ?? row.id,
    description: row.title ?? '',
    status: row.status,
    phaseId: row.parent,
    needs: (row.depends_on ?? []).map((id) => codes.get(id) ?? id),
  }));
}

/** The sections of a roadmap the settings do not name. `capture` never opens that one. A feature's own record tells its state. */
function plainSectionRows(cwd) {
  const path = resolveRoadmapPath(cwd);
  // Its warnings are about blocks and unit folders, which a build list does not use.
  const { records } = buildRoadmapRecords({ text: readDocument(path), root: cwd, roadmapFile: relative(cwd, path), explicitEdges: true, knownDep: () => true, warn: () => {} });
  return records.filter((row) => row.level === 'feature').map((row) => {
    const code = row.code ?? row.id;
    const recorded = needsOf(cwd, code);
    return { code, description: row.title ?? '', status: readFeature(cwd, code, resolveFeaturesPath(cwd))?.status ?? row.status, phaseId: row.parent,
      needs: recorded.length > 0 ? recorded : row.depends_on ?? [] };
  });
}

/** Rows that record their prerequisites, with the graph of them. */
function recordedGraph(entries) {
  const known = new Set(entries.map((row) => row.code));
  if (known.size !== entries.length) throw new Error('This roadmap uses one code for two features. Nothing was started.');
  return { entries, dag: entries.map(({ code, needs }) => ({ code, deps: [...new Set(needs)].filter((dep) => known.has(dep)) })) };
}

/** What each row of an ordinary roadmap says it waits for. The order of the table stays the order of the build. */
function recordedNeeds(cwd) {
  try {
    const rows = capture(cwd).data.features;
    const codes = new Map(rows.map((row) => [row.id, row.code ?? row.id]));
    return new Map(rows.map((row) => [row.code ?? row.id, (row.depends_on ?? []).map((id) => codes.get(id) ?? id)]));
  } catch (error) {
    console.warn(`[build-all] WARNING: what the features wait for could not be read, so it is not shown: ${error.message}`);
    return new Map();
  }
}

/** The rows and their dependency graph. An enrolled roadmap records its dependencies, a table has only its order. */
function readRows(cwd, roadmapPath) {
  if (!roadmapPath && isEnrolled(cwd)) return recordedGraph(enrolledRows(cwd));
  const path = roadmapPath ?? resolveRoadmapPath(cwd);
  if (!existsSync(path)) throw new Error(`ROADMAP.md not found at ${path}`);
  const entries = parseRoadmap(readDocument(path));
  if (!roadmapPath && !entries.some((row) => !row.code.startsWith('_anon_'))) {
    const sections = sectionRows(cwd);
    if (sections.length > 0) return recordedGraph(sections);
  }
  const needs = roadmapPath ? new Map() : recordedNeeds(cwd);
  const table = { entries: entries.map((row) => ({ ...row, needs: needs.get(row.code) ?? [] })), dag: buildDag(entries) };
  return roadmapPath ? table : withSections(cwd, table);
}

/** The table in its own order, then the sections it does not name, each after what it records as its prerequisites. */
function withSections(cwd, { entries, dag }) {
  const inTable = new Set(entries.map((row) => row.code));
  const sections = sectionRows(cwd).filter((row) => !inTable.has(row.code));
  if (sections.length === 0) return { entries, dag };
  // The reader lists only the sections of such a roadmap, so what a row of the table waits for comes from its own record.
  const rows = entries.map((row) => ({ ...row, needs: row.needs.length > 0 ? row.needs : needsOf(cwd, row.code) }));
  const among = recordedGraph(sections).dag;
  const linked = sections.map(({ code, needs }) => ({ code, deps: [...new Set(needs)].filter((dep) => inTable.has(dep) || sections.some((row) => row.code === dep)) }));
  return { entries: [...rows, ...sections], dag: [...dag, ...linked], sequence: [...topoSort(dag), ...topoSort(among)] };
}

function needsOf(cwd, code) {
  if (code.startsWith('_anon_')) return [];
  const record = readFeature(cwd, code, resolveFeaturesPath(cwd));
  const links = (record?.links ?? []).filter(localPrerequisite).map((link) => link.to_code);
  return [...(Array.isArray(record?.depends_on) ? record.depends_on : []), ...links].filter((id) => typeof id === 'string' && id);
}

// 2. The choice

/** The rows the caller asked for: an explicit list, a prefix, or all of them. */
function asked({ features, filter }) {
  if (features) {
    const wanted = new Set(features.map((code) => code.toUpperCase()));
    return (code) => wanted.has(code.toUpperCase());
  }
  return filter ? (code) => code.toUpperCase().startsWith(filter.toUpperCase()) : () => true;
}

/** Prerequisites that are neither done nor built earlier in this list. */
function openNeeds(needs, statuses, earlier) {
  return [...new Set(needs)].filter((code) => statuses.get(code) !== 'COMPLETE' && !earlier.has(code));
}

/**
 * @param {{ cwd: string, roadmapPath?: string, features?: string[], filter?: string }} opts
 * @returns {{ order: PlannedBuild[], leftOut: LeftOut[], entries: object[], dag: import('./build-dag.js').DagNode[] }}
 */
export function planBuildAll({ cwd, roadmapPath, features, filter }) {
  const { entries, dag, sequence = topoSort(dag) } = readRows(cwd, roadmapPath);
  const wanted = asked({ features: features?.length ? features : null, filter });
  const rows = new Map();
  for (const row of entries) {
    if (!row.code.startsWith('_anon_') && !rows.has(row.code)) rows.set(row.code, row);
  }
  const buildable = new Set(filterBuildable(entries).map((row) => row.code).filter(wanted));
  const statuses = new Map([...rows.values()].map((row) => [row.code, row.status]));
  const about = ({ code, description, status }) => ({ code, title: description ?? '', status });

  const earlier = new Set();
  const order = sequence.filter((code) => buildable.has(code)).map((code) => {
    const row = rows.get(code);
    const waitsFor = openNeeds(row.needs, statuses, earlier);
    earlier.add(code);
    return { ...about(row), ...(waitsFor.length > 0 ? { waitsFor } : {}) };
  });
  const leftOut = [...rows.values()].filter((row) => wanted(row.code) && !buildable.has(row.code))
    .map((row) => ({ ...about(row), why: WHY[row.status] ?? 'not open for building' }));
  return { order, leftOut, entries, dag };
}
