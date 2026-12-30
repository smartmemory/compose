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
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { ProjectFileError, readProjectFile } from '../server/project-files.js';

import { bindSources, reviewedRecord, singleSourceRevision, sourceRevision, SOURCE_CHANGED, validRevisions } from './build-all-source.js';
import { deriveId } from './discover-workspaces.js';
import { hash } from './roadmap-journal.js';
import { buildDag, cycleFaults, topoSort } from './build-dag.js';
import { activeSweep, startIsClaimed } from './build-start-claim.js';
import { isDesignNameLine } from './design-version.js';
import { readFeature } from './feature-json.js';
import { _internals } from './feature-writer.js';
import { itemStartFault, looseItem } from './item-place.js';
import { readDocument } from './key-files.js';
import { resolveFeaturesPath, resolveRoadmapPath } from './project-paths.js';
import { liveRecordsConfig } from './roadmap-live-records.js';
import { filterBuildable, parseRoadmap } from './roadmap-parser.js';
import { declaredPrerequisites, localCode, recordPrerequisites } from './roadmap-prerequisite.js';
import { copiesOf } from './roadmap-reader/copies.js';
import { capture } from './roadmap-reader/snapshot.js';
import { ON_HOLD, holdWords, releaseHolds } from './release-hold.js';
import { readProjectConfig } from './project-rules.js';
import { buildMark, markReason, readBuildPlaces, manualHolds, selectedPlaces } from './build-all-holds.js';
import { buildSections } from './build-all-sections.js';
import { buildRoadmapRecords } from './roadmap-records-build.js';
import { unreadableFor, unreadableWords } from './unreadable-start.js';

/** Said when the roadmap names no feature at all, done ones included. */
export const NO_FEATURES = 'No feature was found on the roadmap. Give each one a row with its code in a table, or a section "### CODE-1 — Title".';

/** Why a status keeps a feature out of the sweep, in plain words. */
const WHY = {
  COMPLETE: 'already done', DONE: 'already done', LANDED: 'already done', SHIPPED: 'already done',
  SUPERSEDED: 'replaced by something else',
  PARKED: 'parked',
  KILLED: 'dropped',
  BLOCKED: 'blocked',
};

/** The states of a finished prerequisite, the same ones as on the roadmap page. */
const FINISHED = new Set(['COMPLETE', 'DONE', 'LANDED', 'SHIPPED']);

/**
 * `waitsFor`: the feature is open itself, but these prerequisites are not finished.
 * @typedef {{ code: string, title: string, status: string, sourceRevision: string }} PlannedBuild
 * @typedef {{ code: string, title: string, status: string, why: string, waitsFor?: string[] }} LeftOut
 */

// 1. The rows of the roadmap

const isEnrolled = (cwd) => existsSync(join(cwd, '.compose', 'roadmap-portfolio.json'));

/** The rows of an enrolled roadmap, in its order. `needs` holds the codes a row names as its prerequisites. */
function enrolledRows(cwd) {
  const { workspace, features, references, project } = capture(cwd).data;
  const own = features.filter((row) => (!project || row.project === project) && (row.itemLevel ?? 'feature') === 'feature');
  const all = [...features, ...references ?? []];
  // A foreign endpoint keeps its qualified identity even when its short code exists here.
  const count = new Map();
  for (const row of own) count.set(row.code, (count.get(row.code) ?? 0) + 1);
  const codes = new Map(own.map(row => [row.id, count.get(row.code) > 1 ? row.id : row.code ?? row.id]));
  const rows = own.map((row) => ({
    code: codes.get(row.id),
    sourceId: row.id,
    project: row.project,
    ...(count.get(row.code) > 1 && { ambiguousCode: row.code }),
    description: row.title ?? '',
    status: row.status,
    phaseId: row.parent,
    needs: (row.depends_on ?? []).map((id) => codes.get(id) ?? id),
  }));
  // A prerequisite can be an item of another project or level, or an archived one.
  const key = row => codes.get(row.id) ?? row.id;
  const states = new Map(all.map(row => [key(row), row.status]));
  const evidence = new Map(all.map(row => [key(row), hash([row.id, row.project, row.product, row.source.file, row.files])]));
  return bindSources(cwd, workspace, join(cwd, '.compose/roadmap-portfolio.json'), { ...graph(rows), states }, evidence);
}

// Read the same text for the table and the sections. Configured sources also contribute document revisions.
function sourceRows(cwd, path, text, registered) {
  const snapshot = liveRecordsConfig(cwd) && capture(cwd, { allowEmpty: true });
  if (snapshot && snapshot.lines?.join('\n') !== text) throw new Error('Roadmap changed during preview');
  const features = snapshot ? snapshot.data.features : buildRoadmapRecords({
    text, root: cwd, roadmapFile: relative(cwd, path), explicitEdges: true, knownDep: () => true, warn: () => {},
  }).records.filter(row => row.level === 'feature');
  const entryOf = buildSections(text, registered);
  const codes = new Map(features.map(row => [row.id, row.code ?? row.id]));
  const evidence = new Map(), sections = [];
  for (const row of features) {
    const code = codes.get(row.id);
    const needs = declaredPrerequisites(row).map(id => codes.get(id) ?? id);
    const section = row.source?.line && !row.source.table;
    const start = section && row.source.line - 1;
    const entry = section ? entryOf(start) : null;
    const { 'feature.json': rawRecord, ...documents } = row.files ?? {};
    evidence.set(code, [documents, entry]);
    if (snapshot && ((row.itemLevel ?? 'feature') !== 'feature' || !section)) continue;
    sections.push({ code, description: row.title ?? '', status: row.status, phaseId: row.parent, needs,
      ...(row.dependencySource === 'roadmap' && { textNeeds: row.depends_on }) });
  }
  return { sections, evidence, plain: !snapshot };
}

// Keep the original edges for display and failure propagation. Already finished
// items impose no ordering constraints. Bad records stay visible but never run.
function graph(input, policy = 'declared') {
  const rows = new Map(), faults = new Map();
  for (const row of input) {
    const { code } = row;
    const previous = rows.get(code);
    if (previous) {
      // A record can close an open row. It cannot resolve conflicting declarations in the table.
      const finished = item => !item.fault && FINISHED.has(item.sourceStatus ?? item.status) && FINISHED.has(item.status);
      if (!finished(previous) || !finished(row)) faults.set(code, 'Duplicate feature ' + code + ' on the roadmap. Keep one row for this code.');
    } else {
      rows.set(code, row);
      if (row.fault) faults.set(code, row.fault);
    }
  }
  const entries = [...rows.values()];
  const dag = buildDag(entries, policy);
  if (policy === 'legacy-order') return { entries, dag, sequence: topoSort(dag), policy, faults };
  const finished = code => FINISHED.has(rows.get(code)?.status);
  const ordered = dag.map(({ code, deps }) => ({
    code, deps: finished(code) || faults.has(code) ? [] : deps.filter(id => !finished(id)),
  }));
  for (const [code, why] of cycleFaults(ordered)) faults.set(code, why);
  const sequence = topoSort(ordered.map(node => faults.has(node.code) ? { code: node.code, deps: [] } : node))
    .filter(code => rows.has(code));
  return { entries, dag, sequence, policy, faults };
}

// Join the table to heading details before sorting. A section may be a prerequisite of a table row.
function readRows(cwd, roadmapPath, planning = false, selection, checking) {
  readProjectConfig(cwd); // A damaged configuration cannot select another source by default.
  if (isEnrolled(cwd)) return enrolledRows(cwd);
  const project = deriveId({ root: cwd }).id;
  const path = roadmapPath ?? resolveRoadmapPath(cwd);
  if (!existsSync(path)) throw new Error(`ROADMAP.md not found at ${path}`);
  const text = readDocument(path);
  const { table, places } = planning || selection ? readBuildPlaces(text) : { table: parseRoadmap(text) };
  const dir = resolveFeaturesPath(cwd);
  const declarations = new Map(table.map(row => [row.code, declaration(cwd, row.code, project, dir)]));
  const registered = new Set([...declarations].filter(([, item]) => item.record).map(([code]) => code));
  const { sections, plain, evidence } = !roadmapPath || path === resolveRoadmapPath(cwd)
    ? sourceRows(cwd, path, text, registered) : { sections: [] };
  const byCode = new Map(sections.map(row => [row.code, row]));
  const inTable = new Set(table.map(row => row.code));
  const previous = selection && new Map(selection);
  const records = planning ? new Map() : null;
  let declared = sections.length > 0;
  const entries = [...table, ...sections.filter(row => !inTable.has(row.code))].map(row => {
    const { explicit, needs, fault, recordStatus, recordRevision, record } = declarations.get(row.code) ?? declaration(cwd, row.code, project, dir);
    if (record) records?.set(row.code, record);
    const section = byCode.get(row.code);
    const fromSource = section?.needs ?? [];
    declared ||= explicit || fromSource.length > 0;
    const hard = new Set([...needs, ...fromSource.map(id => localCode(project, id))]);
    // A completed row plus record can retire an old section word, never a new stop.
    const sourceHeld = WHY[row.status] && !FINISHED.has(row.status);
    const recordHeld = WHY[recordStatus] && !FINISHED.has(recordStatus);
    const mark = buildMark(places?.get(row.code), FINISHED.has(row.status) && FINISHED.has(recordStatus),
      previous && (previous.get(row.code) ?? {}));
    const status = mark?.status ?? (!inTable.has(row.code) && plain ? recordStatus ?? row.status
      : !sourceHeld && (recordHeld || (!WHY[row.status] && FINISHED.has(recordStatus))) ? recordStatus : row.status);
    return { ...row, recordRevision, ...(section?.textNeeds && { textNeeds: section.textNeeds }),
      ...(status !== row.status && { sourceStatus: row.status, status }),
      needs: [...hard], ...(fault && { fault }) };
  });
  const read = bindSources(cwd, project, path, graph(entries, declared ? 'declared' : 'legacy-order'), evidence, { records, places, checking });
  if (planning) read.places = places;
  if (selection) {
    read.holds = manualHolds(places, selection);
    // A removed prerequisite may still have a completed record on disk.
    // Preserve its own explanation when checking the work that needs it.
    for (const [code, why] of read.holds) read.faults.set(code, why);
  }
  return read;
}

// Keep a refused record local to its own row. Fail the whole read for a broken project root.
function planningRecord(cwd, code, dir = resolveFeaturesPath(cwd)) {
  let unreadable;
  try {
    const record = readFeature(cwd, code, dir, ({ detail }) => { unreadable = detail; });
    return unreadable ? { fault: unreadableFor(cwd, code) ?? (code + ': ' + unreadable) } : { record };
  } catch (error) {
    const fault = unreadableFor(cwd, code);
    if (!fault) throw error;
    return { fault };
  }
}

// A record that cannot be read tells us nothing about the policy of other rows.
// An intentionally empty or advisory-only declaration does.
function declaration(cwd, code, project = deriveId({ root: cwd }).id, dir) {
  const empty = { needs: [], explicit: false };
  if (code.startsWith('_anon_')) return empty;
  const { record, fault } = planningRecord(cwd, code, dir);
  if (fault) return { ...empty, fault };
  const declared = recordPrerequisites(project, code, record);
  return declared.fault ? declared : { ...declared, record, recordStatus: record?.status, recordRevision: record && hash(reviewedRecord(record)) };
}

// The launcher still accepts a short code. Never dispatch a qualified row as a same-named sibling.
function ambiguousStart(entries, code) {
  const row = entries.find(item => item.ambiguousCode && (item.ambiguousCode === code || item.code === code));
  return row && ('More than one project has ' + row.ambiguousCode + '. Open the owning project before starting it.');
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
function stateReader(cwd, { entries, states, faults, versions, sweep }, copyOf) {
  const own = new Map(entries.map((row) => [row.code, row.status]));
  return (code) => {
    const copy = copyOf(code);
    if (copy) return copy.status;
    if (states || code.includes(':')) return states?.get(code) ?? null;
    if (!own.has(code)) {
      const { record, fault } = planningRecord(cwd, code);
      if (fault) faults?.set(code, fault);
      if (record) {
        versions?.set(code, hash(reviewedRecord(record)));
        sweep?.offList.add(code);
      }
      own.set(code, record?.status ?? null);
    }
    return own.get(code);
  };
}

/**
 * Prerequisites that are not finished. `counts(code)`: one the roadmap does not show as finished counts all the same, but never
 * an item of another project: a build here does not finish it there.
 */
function openNeeds(needs, stateOf, copyOf, counts, faults) {
  return [...new Set(needs)].filter((code) => {
    const status = stateOf(code); // Can discover a damaged prerequisite outside the active list.
    return faults?.has(code) || (!FINISHED.has(status) && (copyOf(code) || !counts(code)));
  });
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
    const { record, fault } = planningRecord(cwd, code);
    return !fault && (!record?.status || FINISHED.has(record.status));
  };
}

// A linked copy is evidence for a prerequisite. Only its owner can start it.
const ownerHold = (code, copy) => copy?.ambiguous
  ? 'More than one project matches ' + code + '. Specify its project in the parent roadmap.'
  : copy && `${code} belongs to ${copy.workspace}. Open that project to start it.`;

/** Why an item of another project does not count as finished, and what to do. */
function copyWords({ workspace, status, opened, ambiguous }) {
  if (ambiguous) return 'more than one project matches, specify the project in the parent roadmap';
  if (status !== null) return `${WHY[status] ?? 'not done yet'} in its own project ${workspace}`;
  if (opened) return `not confirmed: its own project ${workspace} has no clear record of it, check it there`;
  return `not confirmed by its own project ${workspace}: open that project once in Compose, then use Build all on the page`;
}

/** "waits for BD-6 (blocked), OUT-1 (not on the roadmap)". `held`: features that wait for something themselves. `onHold`: a lookup. */
function waitWords(cwd, open, stateOf, copyOf, onHold, faults, { textNeeds, held } = {}) {
  function why(code) {
    if (faults?.has(code)) return faults.get(code);
    if (copyOf(code)) return copyWords(copyOf(code));
    const state = stateOf(code);
    if (state === null && code.includes(':')) {
      const [project, item] = code.split(':');
      if (project === basename(cwd)) {
        const configured = deriveId({ root: cwd }).id;
        if (configured !== project) return `not confirmed by project ${project}. For a local dependency, use the configured workspace ID ${configured}:${item} instead of the folder name`;
      }
      if (!textNeeds?.includes(code)) return 'not confirmed by project ' + project;
      return `not confirmed by project ${project}. Compose read “${project}:” as a project prefix. For a text label, write “${project}: ${item}”`;
    }
    if (state !== null && !WHY[state] && onHold(code)) return ON_HOLD;
    if (held?.has(code)) return 'waits itself';
    return state === null ? 'not on the roadmap' : WHY[state] ?? 'not done yet';
  }
  return `waits for ${open.map((code) => `${code} (${why(code)})`).join(', ')}`;
}

/**
 * What a feature still waits for right now, in the words of the list, or null. `built` holds what the sweep has built so far,
 * each with the state the list gave it.
 * `resolveWorkspace` finds the other projects open on this server.
 * @param {{ cwd: string, roadmapPath?: string, code: string, built?: Map<string, string>, resolveWorkspace?: Function, requireOpen?: boolean, sourceRevision?: string, sweep?: object, attempted?: boolean }} opts
 */
export function openPrerequisites({ cwd, roadmapPath, code, built = new Map(), resolveWorkspace, requireOpen = false, sourceRevision: expected, sweep, attempted = false }) {
  const selection = sweep?.selection && (activeSweep(cwd)?.selection ?? sweep.selection);
  const running = built.size || attempted ? sweep : undefined;
  const read = readRows(cwd, roadmapPath, false, selection, running && code);
  if (read.holds?.has(code)) return read.holds.get(code);
  const ambiguous = ambiguousStart(read.entries, code);
  if (ambiguous) return ambiguous;
  const row = read.entries.find((entry) => entry.code === code);
  const declared = row ?? declaration(cwd, code);
  const issue = read.faults.get(code) ?? declared.fault;
  if (issue) return issue;
  if (requireOpen) {
    if (!row) return 'no longer on the roadmap';
    if (FINISHED.has(row.status) || !filterBuildable([row]).length) return WHY[row.status] ?? 'not open for building';
  }
  const copyOf = copiesOf(cwd, resolveWorkspace);
  const owner = requireOpen && ownerHold(code, copyOf(code));
  if (owner) return owner;
  const stateOf = stateReader(cwd, read, copyOf);
  const open = openNeeds(declared.needs, stateOf, copyOf, builtCounts(cwd, read, stateOf, built), read.faults);
  if (open.length) return waitWords(cwd, open, stateOf, copyOf, releaseHolds(cwd), read.faults, declared);
  if (expected !== undefined && (!row || sourceRevision(read, row, copyOf, built, built.size ? sweep : undefined, running) !== expected)) return SOURCE_CHANGED;
  return null;
}

/**
 * @param {{ cwd: string, roadmapPath?: string, features?: string[], revisions?: string[], filter?: string, resolveWorkspace?: Function }} opts
 * @returns {{ order: PlannedBuild[], leftOut: LeftOut[], entries: object[], dag: import('./build-dag.js').DagNode[], policy: string, sweep: object, held: Map<string, { why: string, waitsFor?: string[] }> }}
 */
export function planBuildAll({ cwd, roadmapPath, features, revisions, filter, resolveWorkspace }) {
  if (revisions !== undefined && !validRevisions(features, revisions)) throw new Error('Invalid build confirmation');
  const confirmed = revisions && new Map(features.map((code, i) => [code, revisions[i]]));
  const read = readRows(cwd, roadmapPath, true);
  const { entries, dag, sequence, policy, faults, sweep } = read;
  const wanted = asked({ features: features?.length ? features : null, filter });
  const rows = new Map();
  for (const row of entries) {
    if (!row.code.startsWith('_anon_') && !rows.has(row.code)) rows.set(row.code, row);
  }
  const buildable = new Set(filterBuildable(entries).filter(row => !FINISHED.has(row.status)).map(row => row.code));
  const copyOf = copiesOf(cwd, resolveWorkspace);
  const stateOf = stateReader(cwd, read, copyOf);
  const about = ({ code, description, status }) => ({ code, title: description ?? '', status });

  // A held feature does not count as built, so what waits for it is held too.
  const listed = new Map();
  const held = new Map();
  const onHold = releaseHolds(cwd);
  // Keep the reviewed order for independent branches. A new or unready
  // prerequisite still holds its consumer even in a supplied list.
  const selected = confirmed && policy === 'declared' ? features : sequence;
  for (const code of selected) {
    if (!rows.has(code) || !wanted(code)) continue;
    if (faults.has(code)) {
      held.set(code, { why: faults.get(code), fault: true });
      continue;
    }
    if (!buildable.has(code)) continue;
    if (rows.get(code).ambiguousCode) {
      held.set(code, { why: ambiguousStart(entries, code) });
      continue;
    }
    const owner = ownerHold(code, copyOf(code));
    if (owner) { held.set(code, { why: owner }); continue; }
    if (onHold(code)) { held.set(code, { why: ON_HOLD }); continue; }
    const waitsFor = openNeeds(rows.get(code).needs, stateOf, copyOf, (one) => listed.has(one), faults);
    if (waitsFor.length > 0) {
      const why = waitWords(cwd, waitsFor, stateOf, copyOf, onHold, faults, { held, textNeeds: rows.get(code).textNeeds });
      held.set(code, { waitsFor, why });
    } else {
      const revision = sourceRevision(read, rows.get(code), copyOf, listed);
      if (confirmed && confirmed.get(code) !== revision) held.set(code, { why: SOURCE_CHANGED });
      else listed.set(code, revision);
    }
  }
  sweep.selection = selectedPlaces(read, rows, wanted, confirmed);
  const order = [...listed].map(([code, sourceRevision]) => ({ ...about(rows.get(code)), sourceRevision }));
  const leftOut = [...rows.values()].filter((row) => wanted(row.code) && !listed.has(row.code))
    .map((row) => ({ ...about(row), ...(held.get(row.code) ?? {
      why: markReason(buildMark(read.places?.get(row.code)), WHY[row.status]) ?? WHY[row.status] ?? 'not open for building',
    }) }));
  // Positional failure propagation connects the selected builds across skipped
  // rows. A skipped record never becomes a successful prerequisite.
  const selectedDag = policy === 'legacy-order' ? buildDag([...listed.keys()].map(code => rows.get(code))) : dag;
  return { order, leftOut, entries, dag: selectedDag, held, policy, sweep };
}

// 3. One start

/** Report unreadable sources even when another document supplies a usable heading. */
function planOf(cwd, code, documents) {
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
      documents?.push([name, null]);
      skipped.push(name);
      continue;
    }
    documents?.push([name, hash(text)]);
    if (plan) continue;
    const heading = text.split('\n').map((line) => line.replace(/^#+\s*/, '').trim()).find((line) => line && !isDesignNameLine(line));
    if (heading) {
      plan = heading.slice(0, 200);
      if (!documents) break;
    }
  }
  return skipped.length ? { plan, planWarning: `Could not read ${skipped.join(', ')} for this preview.` } : { plan };
}

const refusal = (status, error) => ({ ok: false, status, error: `${error} Nothing was started.` });
const changedStart = () => refusal(409, 'The source or prerequisites changed. Review this start again.');
const BY_HAND = (mode, code) => `compose ${mode === 'bug' ? 'fix' : 'build'} ${code}`;

/**
 * May this one code be started now? The same holds and the same words as "Build all".
 * A build that is already at work holds the claim of its code: it was admitted, so its own requests pass.
 * `item`: the item it is started from. `again`: an earlier build (or GSD, which works on a built feature) goes over the same
 * work once more, so a finished or an unlisted code is no reason to refuse.
 * @param {{ cwd: string, code: string, mode?: string, item?: object, again?: boolean, resolveWorkspace?: Function, evidence?: boolean, sourceRevision?: string }} opts
 * @returns {{ ok: true, code: string, title: string|null, plan: string|null, prerequisites?: string[], sourceRevision?: string } | { ok: false, status: number, error: string }}
 */
export function checkBuildStart({ cwd, code, mode = 'feature', item, again = false, resolveWorkspace, evidence = false, sourceRevision: expected }) {
  // Only unversioned internal checks may rely on a running build's admission.
  const review = evidence || expected !== undefined;
  if (!existsSync(join(cwd, '.compose', 'compose.json'))) {
    if (!review) return { ok: true, code, title: null, plan: null };
    const prior = expected !== undefined ? 'The project settings changed. ' : '';
    return refusal(409, prior + 'This folder needs a Compose project. Run compose init or restore .compose/compose.json, then review this start again.');
  }
  if (!review && startIsClaimed(cwd, code)) return { ok: true, code, title: null, plan: null };
  try {
    const answer = judgeStart({ cwd, code, mode, item: item ?? looseItem(cwd, code), again, resolveWorkspace, review });
    return answer.ok && expected !== undefined && answer.sourceRevision !== expected ? changedStart() : answer;
  } catch (error) {
    console.warn(`[build] WARNING: whether ${code} may start could not be read: ${error.message}`);
    return refusal(503, `The roadmap could not be read clearly, so nobody can tell whether ${code} may start. Repair the roadmap, or start it in the terminal: ${BY_HAND(mode, code)}.`);
  }
}

function judgeStart({ cwd, code, mode, item, again, resolveWorkspace, review }) {
  const unreadable = unreadableFor(cwd, code);
  if (unreadable) return { ok: false, status: 409, error: unreadableWords(unreadable) };
  const fault = itemStartFault(cwd, code, item);
  if (fault) return { ok: false, status: 409, error: fault };
  const listed = isEnrolled(cwd) || existsSync(resolveRoadmapPath(cwd));
  if (review && !listed) readProjectConfig(cwd);
  const read = listed ? readRows(cwd) : { entries: [], versions: new Map(), faults: new Map() };
  const ambiguous = ambiguousStart(read.entries, code);
  if (ambiguous) return refusal(409, ambiguous);
  const plain = !/[\\/]/.test(code) && !code.startsWith('.') && !code.startsWith('_anon_');
  const row = plain ? read.entries.find((entry) => entry.code === code) : null;
  const declared = row ?? (plain ? declaration(cwd, code) : { needs: [] });
  const issue = read.faults?.get(code) ?? declared.fault;
  if (issue) return refusal(409, issue);
  const record = plain ? readFeature(cwd, code, resolveFeaturesPath(cwd)) : null;
  const folder = plain && existsSync(join(resolveFeaturesPath(cwd), code));
  const mine = item && [item.id, item.featureCode, item.lifecycle?.featureCode].includes(code);
  // A bug and a plan may be new work that has no record yet. An enrolled roadmap is the list of what may be built.
  if (!row && !record && !folder && !again && !['bug', 'plan'].includes(mode) && (!mine || isEnrolled(cwd))) {
    return refusal(404, mine ? 'This item is not on the roadmap of the project. Put it on the roadmap first, then start it there.'
      : `This project has no feature ${code}. Check the code, or put it on the roadmap first.`);
  }
  const copyOf = copiesOf(cwd, resolveWorkspace);
  const owner = ownerHold(code, copyOf(code));
  if (owner) return refusal(409, owner);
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
  const open = openNeeds(declared.needs, stateOf, copyOf, () => false, read.faults);
  if (open.length > 0) {
    return refusal(409, `${code} ${waitWords(cwd, open, stateOf, copyOf, onHold, read.faults, declared)}. Finish that first, or start it all the same in the terminal: ${BY_HAND(mode, code)}.`);
  }
  const documents = review ? [] : undefined;
  const title = record?.title || row?.description || record?.description || item?.title || null;
  const about = { ok: true, code, title, ...(plain ? planOf(cwd, code, documents) : { plan: null }) };
  if (!review) return about;
  const revision = singleSourceRevision({ cwd, code, mode, item, record, folder, documents, read, declared, copyOf });
  return { ...about, sourceRevision: revision, prerequisites: declared.needs };
}
