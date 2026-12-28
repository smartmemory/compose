/**
 * build-all-plan.js: which features "Build all" builds, in which order, and which it leaves out and why.
 *
 * Read-only. The page asks for it before its question and `runBuildAll` builds from the same answer. An ordinary roadmap is
 * read from its table, as before, and from its `### CODE — title` sections. With both, the table comes first and a section that
 * only details a row of the table adds nothing. An enrolled roadmap is read through its own reader, because its file is no longer the truth.
 *
 * One rule says whether the prerequisites of a feature are finished (`openNeeds`). The list, the sweep before each start and
 * a start by hand all ask it, so what the person was shown is what happens. `checkBuildStart` puts the same rules to one code:
 * every start from a page and the lifecycle route go through it.
 */
import { existsSync, lstatSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { ProjectFileError, readProjectFile } from '../server/project-files.js';

import { buildDag, topoSort } from './build-dag.js';
import { startIsClaimed } from './build-start-claim.js';
import { isDesignNameLine } from './design-version.js';
import { readFeature } from './feature-json.js';
import { _internals } from './feature-writer.js';
import { itemStartFault, looseItem } from './item-place.js';
import { readDocument } from './key-files.js';
import { resolveFeaturesPath, resolveRoadmapPath } from './project-paths.js';
import { liveRecordsConfig } from './roadmap-live-records.js';
import { filterBuildable, parseRoadmap } from './roadmap-parser.js';
import { localPrerequisite } from './roadmap-prerequisite.js';
import { copiesOf } from './roadmap-reader/copies.js';
import { capture } from './roadmap-reader/snapshot.js';
import { ON_HOLD, holdWords, releaseHolds } from './release-hold.js';
import { buildRoadmapRecords } from './roadmap-records-build.js';
import { unreadableFor, unreadableWords } from './unreadable-start.js';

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

/** The states of a finished prerequisite, the same ones as on the roadmap page. */
const FINISHED = new Set(['COMPLETE', 'DONE', 'LANDED', 'SHIPPED']);

/**
 * `waitsFor`: the feature is open itself, but these prerequisites are not finished.
 * @typedef {{ code: string, title: string, status: string }} PlannedBuild
 * @typedef {{ code: string, title: string, status: string, why: string, waitsFor?: string[] }} LeftOut
 */

// 1. The rows of the roadmap

const isEnrolled = (cwd) => existsSync(join(cwd, '.compose', 'roadmap-portfolio.json'));

/** The rows of an enrolled roadmap, in its order. `needs` holds the codes a row names as its prerequisites. */
function enrolledRows(cwd) {
  const { features, references, project } = capture(cwd).data;
  const own = features.filter((row) => (!project || row.project === project) && (row.itemLevel ?? 'feature') === 'feature');
  const all = [...features, ...references ?? []];
  const codes = new Map(all.map((row) => [row.id, row.code ?? row.id]));
  const rows = own.map((row) => ({
    code: row.code,
    description: row.title ?? '',
    status: row.status,
    phaseId: row.parent,
    needs: (row.depends_on ?? []).map((id) => codes.get(id) ?? id),
  }));
  // A prerequisite can be an item of another project or level, or an archived one.
  return { rows, states: new Map(all.map((row) => [row.code ?? row.id, row.status])) };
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

/** What each row of an ordinary roadmap says it waits for. The order of the table stays the order of the build. A row missing here is asked itself. */
function recordedNeeds(cwd) {
  try {
    const rows = capture(cwd).data.features;
    const codes = new Map(rows.map((row) => [row.id, row.code ?? row.id]));
    return new Map(rows.map((row) => [row.code ?? row.id, (row.depends_on ?? []).map((id) => codes.get(id) ?? id)]));
  } catch (error) {
    console.warn(`[build-all] WARNING: what the features wait for could not be read from the roadmap, so the record of each feature is asked: ${error.message}`);
    return new Map();
  }
}

/** The rows and their dependency graph. An enrolled roadmap records its dependencies, a table has only its order. */
function readRows(cwd, roadmapPath) {
  if (!roadmapPath && isEnrolled(cwd)) {
    const { rows, states } = enrolledRows(cwd);
    return { ...recordedGraph(rows), states };
  }
  const path = roadmapPath ?? resolveRoadmapPath(cwd);
  if (!existsSync(path)) throw new Error(`ROADMAP.md not found at ${path}`);
  const entries = parseRoadmap(readDocument(path));
  if (!roadmapPath && !entries.some((row) => !row.code.startsWith('_anon_'))) {
    const sections = sectionRows(cwd);
    if (sections.length > 0) return recordedGraph(sections);
  }
  const needs = roadmapPath ? new Map() : recordedNeeds(cwd);
  const table = { entries: entries.map((row) => ({ ...row, needs: needs.get(row.code) ?? (roadmapPath ? [] : needsOf(cwd, row.code)) })), dag: buildDag(entries) };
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

/**
 * The state of any item a feature can wait for. One that left the roadmap, an archived one for example, still has its own record.
 * Of an item that belongs to another project (`copyOf`) only that project's own word counts, null when it gave none.
 */
function stateReader(cwd, { entries, states }, copyOf) {
  const own = new Map(entries.map((row) => [row.code, row.status]));
  return (code) => {
    const copy = copyOf(code);
    return copy ? copy.status : own.get(code) ?? states?.get(code) ?? readFeature(cwd, code, resolveFeaturesPath(cwd))?.status ?? null;
  };
}

/**
 * Prerequisites that are not finished. `counts(code)`: one the roadmap does not show as finished counts all the same, but never
 * an item of another project: a build here does not finish it there.
 */
function openNeeds(needs, stateOf, copyOf, counts) {
  return [...new Set(needs)].filter((code) => !FINISHED.has(stateOf(code)) && (copyOf(code) || !counts(code)));
}

/**
 * May a prerequisite the sweep built itself count as finished although the roadmap does not say so? Only where the roadmap has
 * no state to give: it names no state at all, or a build never writes its row (a table kept by hand) and the row still reads as
 * it did before that build. Then the record of the feature decides, and "built" stands in only for a feature without a record.
 * @param {Map<string, string>} built - what the sweep has built so far, with the state the roadmap gave it before
 */
function builtCounts(cwd, { states }, stateOf, built) {
  return (code) => {
    if (!built.has(code)) return false;
    const now = stateOf(code);
    if (now === null) return true;
    if (states || now !== built.get(code)) return false; // an enrolled roadmap is the record, and a row that moved speaks for itself
    const recorded = readFeature(cwd, code, resolveFeaturesPath(cwd))?.status ?? null;
    return recorded === null || FINISHED.has(recorded);
  };
}

/** Why an item of another project does not count as finished, and what to do. */
function copyWords({ workspace, status, opened }) {
  if (status !== null) return `${WHY[status] ?? 'not done yet'} in its own project ${workspace}`;
  if (opened) return `not confirmed: its own project ${workspace} has no clear record of it, check it there`;
  return `not confirmed by its own project ${workspace}: open that project once in Compose, then use Build all on the page`;
}

/** "waits for BD-6 (blocked), OUT-1 (not on the roadmap)". `held`: features that wait for something themselves. `onHold`: a lookup. */
function waitWords(open, stateOf, copyOf, onHold, held = new Set()) {
  const why = (code) => (copyOf(code) ? copyWords(copyOf(code)) : !WHY[stateOf(code)] && onHold(code) ? ON_HOLD : held.has(code) ? 'waits itself' : stateOf(code) === null ? 'not on the roadmap' : WHY[stateOf(code)] ?? 'not done yet');
  return `waits for ${open.map((code) => `${code} (${why(code)})`).join(', ')}`;
}

/**
 * What a feature still waits for right now, in the words of the list, or null. `built` holds what the sweep has built so far,
 * each with the state the list gave it.
 * `resolveWorkspace` finds the other projects open on this server.
 * @param {{ cwd: string, roadmapPath?: string, code: string, built?: Map<string, string>, resolveWorkspace?: Function, requireOpen?: boolean }} opts
 */
export function openPrerequisites({ cwd, roadmapPath, code, built = new Map(), resolveWorkspace, requireOpen = false }) {
  const read = readRows(cwd, roadmapPath);
  const row = read.entries.find((entry) => entry.code === code);
  if (requireOpen) {
    if (!row) return 'no longer on the roadmap';
    if (!filterBuildable([row]).length) return WHY[row.status] ?? 'not open for building';
    const record = read.states ? null : readFeature(cwd, code, resolveFeaturesPath(cwd));
    if (record && WHY[record.status]) return WHY[record.status];
  }
  const copyOf = copiesOf(cwd, resolveWorkspace);
  const stateOf = stateReader(cwd, read, copyOf);
  const open = openNeeds(row ? row.needs : needsOf(cwd, code), stateOf, copyOf, builtCounts(cwd, read, stateOf, built));
  return open.length > 0 ? waitWords(open, stateOf, copyOf, releaseHolds(cwd)) : null;
}

/**
 * @param {{ cwd: string, roadmapPath?: string, features?: string[], filter?: string, resolveWorkspace?: Function }} opts
 * @returns {{ order: PlannedBuild[], leftOut: LeftOut[], entries: object[], dag: import('./build-dag.js').DagNode[], held: Map<string, { why: string, waitsFor?: string[] }> }}
 */
export function planBuildAll({ cwd, roadmapPath, features, filter, resolveWorkspace }) {
  const read = readRows(cwd, roadmapPath);
  const { entries, dag, sequence = topoSort(dag) } = read;
  const wanted = asked({ features: features?.length ? features : null, filter });
  const rows = new Map();
  for (const row of entries) {
    if (!row.code.startsWith('_anon_') && !rows.has(row.code)) rows.set(row.code, row);
  }
  const buildable = new Set(filterBuildable(entries).map((row) => row.code).filter(wanted));
  const copyOf = copiesOf(cwd, resolveWorkspace);
  const stateOf = stateReader(cwd, read, copyOf);
  const about = ({ code, description, status }) => ({ code, title: description ?? '', status });

  // A held feature does not count as built, so what waits for it is held too.
  const listed = new Set();
  const held = new Map();
  const onHold = releaseHolds(cwd);
  for (const code of sequence.filter((one) => buildable.has(one))) {
    const unreadable = unreadableFor(cwd, code);
    if (unreadable) { held.set(code, { why: unreadable }); continue; }
    if (onHold(code)) { held.set(code, { why: ON_HOLD }); continue; }
    const waitsFor = openNeeds(rows.get(code).needs, stateOf, copyOf, (one) => listed.has(one));
    if (waitsFor.length > 0) held.set(code, { waitsFor, why: waitWords(waitsFor, stateOf, copyOf, onHold, new Set(held.keys())) });
    else listed.add(code);
  }
  const order = [...listed].map((code) => about(rows.get(code)));
  const leftOut = [...rows.values()].filter((row) => wanted(row.code) && !listed.has(row.code))
    .map((row) => ({ ...about(row), ...(held.get(row.code) ?? { why: WHY[row.status] ?? 'not open for building' }) }));
  return { order, leftOut, entries, dag, held };
}

// 3. One start

/** Report unreadable sources even when another document supplies a usable heading. */
function planOf(cwd, code) {
  const features = resolveFeaturesPath(cwd);
  const rel = relative(cwd, features);
  // An explicit external feature folder is its own document root. A link
  // in a project must still lead to a document of that project.
  const root = rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) ? features : cwd;
  const skipped = [];
  let plan = null;
  for (const name of ['plan.md', 'blueprint.md', 'design.md']) {
    const file = join(features, code, name);
    let text;
    try {
      if (!lstatSync(file, { throwIfNoEntry: false })) continue;
      text = readProjectFile(root, file, true);
    } catch (error) {
      if (!(error instanceof ProjectFileError) && !['EACCES', 'EPERM', 'ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
      skipped.push(name);
      continue;
    }
    const heading = text.split('\n').map((line) => line.replace(/^#+\s*/, '').trim()).find((line) => line && !isDesignNameLine(line));
    if (heading) {
      plan = heading.slice(0, 200);
      break;
    }
  }
  return skipped.length ? { plan, planWarning: `Could not read ${skipped.join(', ')} for this preview.` } : { plan };
}

const refusal = (status, error) => ({ ok: false, status, error: `${error} Nothing was started.` });
const BY_HAND = (mode, code) => `compose ${mode === 'bug' ? 'fix' : 'build'} ${code}`;

/**
 * May this one code be started now? The same holds and the same words as "Build all".
 * A build that is already at work holds the claim of its code: it was admitted, so its own requests pass.
 * `item`: the item it is started from. `again`: an earlier build (or GSD, which works on a built feature) goes over the same
 * work once more, so a finished or an unlisted code is no reason to refuse.
 * @param {{ cwd: string, code: string, mode?: string, item?: object, again?: boolean, resolveWorkspace?: Function }} opts
 * @returns {{ ok: true, code: string, title: string|null, plan: string|null } | { ok: false, status: number, error: string }}
 */
export function checkBuildStart({ cwd, code, mode = 'feature', item, again = false, resolveWorkspace }) {
  // A folder without Compose has no roadmap to ask. The build itself refuses there.
  if (!existsSync(join(cwd, '.compose', 'compose.json')) || startIsClaimed(cwd, code)) return { ok: true, code, title: null, plan: null };
  try {
    return judgeStart({ cwd, code, mode, item: item ?? looseItem(cwd, code), again, resolveWorkspace });
  } catch (error) {
    console.warn(`[build] WARNING: whether ${code} may start could not be read: ${error.message}`);
    return refusal(503, `The roadmap could not be read clearly, so nobody can tell whether ${code} may start. Repair the roadmap, or start it in the terminal: ${BY_HAND(mode, code)}.`);
  }
}

function judgeStart({ cwd, code, mode, item, again, resolveWorkspace }) {
  const unreadable = unreadableFor(cwd, code);
  if (unreadable) return { ok: false, status: 409, error: unreadableWords(unreadable) };
  const fault = itemStartFault(cwd, code, item);
  if (fault) return { ok: false, status: 409, error: fault };
  const read = isEnrolled(cwd) || existsSync(resolveRoadmapPath(cwd)) ? readRows(cwd) : { entries: [], dag: [] };
  const plain = !/[\\/]/.test(code) && !code.startsWith('.') && !code.startsWith('_anon_');
  const row = plain ? read.entries.find((entry) => entry.code === code) : null;
  const record = plain ? readFeature(cwd, code, resolveFeaturesPath(cwd)) : null;
  const folder = plain && existsSync(join(resolveFeaturesPath(cwd), code));
  const mine = item && [item.id, item.featureCode, item.lifecycle?.featureCode].includes(code);
  // A bug and a plan may be new work that has no record yet. An enrolled roadmap is the list of what may be built.
  if (!row && !record && !folder && !again && !['bug', 'plan'].includes(mode) && (!mine || isEnrolled(cwd))) {
    return refusal(404, mine ? 'This item is not on the roadmap of the project. Put it on the roadmap first, then start it there.'
      : `This project has no feature ${code}. Check the code, or put it on the roadmap first.`);
  }
  const copyOf = copiesOf(cwd, resolveWorkspace);
  const stateOf = stateReader(cwd, read, copyOf);
  // The roadmap speaks for its feature. An item that no build follows yet speaks for itself.
  const recorded = row || record ? stateOf(code) : null;
  const states = [recorded, item && !item.lifecycle ? item.status : null]
    .filter((state) => typeof state === 'string').map((state) => state.toUpperCase());
  const held = states.find((state) => (FINISHED.has(state) ? !again : WHY[state]));
  if (held) {
    // A record that is final has no way back to planned, so the way on is another one.
    const final = typeof recorded === 'string' && !_internals.TRANSITIONS[recorded.toUpperCase()]?.length;
    return refusal(409, `${row || record || !item ? code : 'This item'} is ${WHY[held] ?? WHY.COMPLETE}${final
      ? ', and that is final. Make a new item for more work.' : '. To build it, first set its status back to planned.'}`);
  }
  const onHold = releaseHolds(cwd);
  if (plain && onHold(code)) return { ok: false, status: 409, error: holdWords(code) };
  const open = openNeeds(row ? row.needs : plain ? needsOf(cwd, code) : [], stateOf, copyOf, () => false);
  if (open.length > 0) {
    return refusal(409, `${code} ${waitWords(open, stateOf, copyOf, onHold)}. Finish that first, or start it all the same in the terminal: ${BY_HAND(mode, code)}.`);
  }
  return { ok: true, code, title: record?.title || row?.description || record?.description || item?.title || null, ...(plain ? planOf(cwd, code) : { plan: null }) };
}
