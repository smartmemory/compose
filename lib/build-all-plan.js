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

import { buildDag, cycleFaults, topoSort } from './build-dag.js';
import { startIsClaimed } from './build-start-claim.js';
import { isDesignNameLine } from './design-version.js';
import { readFeature } from './feature-json.js';
import { _internals } from './feature-writer.js';
import { itemStartFault, looseItem } from './item-place.js';
import { readDocument } from './key-files.js';
import { resolveFeaturesPath, resolveRoadmapPath } from './project-paths.js';
import { liveRecordsConfig } from './roadmap-live-records.js';
import { filterBuildable, parseRoadmap } from './roadmap-parser.js';
import { qualified } from './roadmap-execution.js';
import { copiesOf } from './roadmap-reader/copies.js';
import { capture } from './roadmap-reader/snapshot.js';
import { ON_HOLD, holdWords, releaseHolds } from './release-hold.js';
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
  return { rows, states: new Map(all.map(row => [codes.get(row.id) ?? row.id, row.status])) };
}

// A configured source supplies both table and heading links. Read it once per eligibility check.
function sourceRows(cwd) {
  if (!liveRecordsConfig(cwd)) return { sections: plainSectionRows(cwd), links: new Map(), plain: true };
  const { features } = capture(cwd, { allowEmpty: true }).data;
  const codes = new Map(features.map(row => [row.id, row.code ?? row.id]));
  const links = new Map(features.filter(row => row.dependencySource === 'graph')
    .map(row => [row.code ?? row.id, row.depends_on.map(id => codes.get(id) ?? id)]));
  const sections = features.filter(row => (row.itemLevel ?? 'feature') === 'feature' && row.source?.line && !row.source.table)
    .map(row => ({
      code: row.code ?? row.id, description: row.title ?? '', status: row.status, phaseId: row.parent,
      needs: (row.depends_on ?? []).map(id => codes.get(id) ?? id),
    }));
  return { sections, links };
}

/** The sections of a roadmap the settings do not name. `capture` never opens that one. A feature's own record tells its state. */
function plainSectionRows(cwd) {
  const path = resolveRoadmapPath(cwd);
  // Its warnings are about blocks and unit folders, which a build list does not use.
  const { records } = buildRoadmapRecords({ text: readDocument(path), root: cwd, roadmapFile: relative(cwd, path), explicitEdges: true, knownDep: () => true, warn: () => {} });
  return records.filter((row) => row.level === 'feature').map((row) => {
    const code = row.code ?? row.id;
    return { code, description: row.title ?? '', status: row.status, phaseId: row.parent,
      needs: row.depends_on ?? [] };
  });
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
  const ordered = dag.map(node => FINISHED.has(rows.get(node.code).status) || faults.has(node.code)
    ? { code: node.code, deps: [] } : node);
  for (const [code, why] of cycleFaults(ordered)) faults.set(code, why);
  const sequence = topoSort(ordered.map(node => faults.has(node.code) ? { code: node.code, deps: [] } : node))
    .filter(code => rows.has(code));
  return { entries, dag, sequence, policy, faults };
}

// Join the table to heading details before sorting. A section may be a prerequisite of a table row.
function readRows(cwd, roadmapPath) {
  if (isEnrolled(cwd)) {
    const { rows, states } = enrolledRows(cwd);
    return { ...graph(rows), states };
  }
  const path = roadmapPath ?? resolveRoadmapPath(cwd);
  if (!existsSync(path)) throw new Error(`ROADMAP.md not found at ${path}`);
  const table = parseRoadmap(readDocument(path));
  const { sections, links, plain } = !roadmapPath || path === resolveRoadmapPath(cwd)
    ? sourceRows(cwd) : { sections: [], links: new Map() };
  const byCode = new Map(sections.map(row => [row.code, row]));
  const inTable = new Set(table.map(row => row.code));
  let declared = sections.length > 0;
  const entries = [...table, ...sections.filter(row => !inTable.has(row.code))].map(row => {
    const { explicit, needs, fault, recordStatus } = declaration(cwd, row.code);
    const fromSource = [...(byCode.get(row.code)?.needs ?? []), ...(links.get(row.code) ?? [])];
    declared ||= explicit || fromSource.length > 0;
    const hard = new Set([...needs, ...fromSource.map(id => localCode(basename(cwd), id))]);
    // An explicit hold in a table still wins, even if a build just wrote a completion record.
    const status = inTable.has(row.code)
      ? (!WHY[row.status] && WHY[recordStatus] ? recordStatus : row.status)
      : (plain ? recordStatus ?? row.status : row.status);
    return { ...row, ...(status !== row.status && { sourceStatus: row.status, status }),
      needs: [...hard], ...(fault && { fault }) };
  });
  return graph(entries, declared ? 'declared' : 'legacy-order');
}

// A qualified prerequisite belongs to this project only if the full project name matches.
const localCode = (project, name) => name.startsWith(project + ':') ? name.slice(project.length + 1) : name;

// Keep a refused record local to its own row. Fail the whole read for a broken project root.
function planningRecord(cwd, code) {
  const dir = resolveFeaturesPath(cwd);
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
function declaration(cwd, code) {
  const empty = { needs: [], explicit: false };
  if (code.startsWith('_anon_')) return empty;
  const { record, fault } = planningRecord(cwd, code);
  if (fault) return { ...empty, fault };
  const explicit = record?.links !== undefined || record?.depends_on !== undefined;
  const { depends_on: needs = [], links = [] } = record ?? {};
  const invalid = field => ({ ...empty, fault: 'Invalid ' + field + ' in ' + code + '/feature.json. Check its prerequisites.' });
  const valid = value => typeof value === 'string' && value.trim() && !/[\\/]/.test(value) && !value.startsWith('.');
  if (!Array.isArray(needs) || !needs.every(valid)) return invalid('depends_on');
  if (!Array.isArray(links)) return invalid('links (expected a list of relationships)');
  // The plain roadmap reader identifies its owning project by the root folder.
  const project = basename(cwd);
  const local = name => localCode(project, name);
  const hard = new Set(needs.map(local));
  for (const link of links) {
    if (!link || typeof link.kind !== 'string') return invalid('link');
    if (link.kind !== 'depends_on') continue;
    if (!valid(link.to_code) || (link.strength !== undefined && !['hard', 'soft'].includes(link.strength)) ||
        (link.to_project !== undefined && !valid(link.to_project))) return invalid('prerequisite link');
    if (link.strength === 'soft') continue;
    hard.add(link.to_project === undefined || link.to_project === project ? local(link.to_code) : qualified(link.to_project, link.to_code));
  }
  return { explicit, needs: [...hard], recordStatus: record?.status };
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
function stateReader(cwd, { entries, states, faults }, copyOf) {
  const own = new Map(entries.map((row) => [row.code, row.status]));
  return (code) => {
    const copy = copyOf(code);
    if (copy) return copy.status;
    if (states || code.includes(':')) return states?.get(code) ?? null;
    if (!own.has(code)) {
      const { record, fault } = planningRecord(cwd, code);
      if (fault) faults?.set(code, fault);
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

/** Why an item of another project does not count as finished, and what to do. */
function copyWords({ workspace, status, opened }) {
  if (status !== null) return `${WHY[status] ?? 'not done yet'} in its own project ${workspace}`;
  if (opened) return `not confirmed: its own project ${workspace} has no clear record of it, check it there`;
  return `not confirmed by its own project ${workspace}: open that project once in Compose, then use Build all on the page`;
}

/** "waits for BD-6 (blocked), OUT-1 (not on the roadmap)". `held`: features that wait for something themselves. `onHold`: a lookup. */
function waitWords(open, stateOf, copyOf, onHold, faults, held = new Map()) {
  function why(code) {
    if (faults?.has(code)) return faults.get(code);
    if (copyOf(code)) return copyWords(copyOf(code));
    const state = stateOf(code);
    if (state === null && code.includes(':')) return 'not confirmed by project ' + code.split(':')[0];
    if (state !== null && !WHY[state] && onHold(code)) return ON_HOLD;
    if (held.has(code)) return 'waits itself';
    return state === null ? 'not on the roadmap' : WHY[state] ?? 'not done yet';
  }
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
  const ambiguous = ambiguousStart(read.entries, code);
  if (ambiguous) return ambiguous;
  const row = read.entries.find((entry) => entry.code === code);
  const declared = row ?? declaration(cwd, code);
  const issue = read.faults.get(code) ?? declared.fault;
  if (issue) return issue;
  if (requireOpen) {
    if (!row) return 'no longer on the roadmap';
    if (FINISHED.has(row.status) || !filterBuildable([row]).length) return WHY[row.status] ?? 'not open for building';
    // Table rows and unconfigured sections already carry their effective status.
    if (!read.states && !row.sourceStatus) {
      const { record, fault } = planningRecord(cwd, code);
      if (fault || WHY[record?.status]) return fault || WHY[record.status];
    }
  }
  const copyOf = copiesOf(cwd, resolveWorkspace);
  const stateOf = stateReader(cwd, read, copyOf);
  const open = openNeeds(declared.needs, stateOf, copyOf, builtCounts(cwd, read, stateOf, built), read.faults);
  return open.length > 0 ? waitWords(open, stateOf, copyOf, releaseHolds(cwd), read.faults) : null;
}

/**
 * @param {{ cwd: string, roadmapPath?: string, features?: string[], filter?: string, resolveWorkspace?: Function }} opts
 * @returns {{ order: PlannedBuild[], leftOut: LeftOut[], entries: object[], dag: import('./build-dag.js').DagNode[], policy: string, held: Map<string, { why: string, waitsFor?: string[] }> }}
 */
export function planBuildAll({ cwd, roadmapPath, features, filter, resolveWorkspace }) {
  const read = readRows(cwd, roadmapPath);
  const { entries, dag, sequence, policy, faults } = read;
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
  const listed = new Set();
  const held = new Map();
  const onHold = releaseHolds(cwd);
  for (const code of sequence) {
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
    if (onHold(code)) { held.set(code, { why: ON_HOLD }); continue; }
    const waitsFor = openNeeds(rows.get(code).needs, stateOf, copyOf, (one) => listed.has(one), faults);
    if (waitsFor.length > 0) held.set(code, { waitsFor, why: waitWords(waitsFor, stateOf, copyOf, onHold, faults, held) });
    else listed.add(code);
  }
  const order = [...listed].map((code) => about(rows.get(code)));
  const leftOut = [...rows.values()].filter((row) => wanted(row.code) && !listed.has(row.code))
    .map((row) => ({ ...about(row), ...(held.get(row.code) ?? { why: WHY[row.status] ?? 'not open for building' }) }));
  // Positional failure propagation connects the selected builds across skipped
  // rows. A skipped record never becomes a successful prerequisite.
  const selectedDag = policy === 'legacy-order' ? buildDag([...listed].map(code => rows.get(code))) : dag;
  return { order, leftOut, entries, dag: selectedDag, held, policy };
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
    return refusal(409, `${code} ${waitWords(open, stateOf, copyOf, onHold, read.faults)}. Finish that first, or start it all the same in the terminal: ${BY_HAND(mode, code)}.`);
  }
  return { ok: true, code, title: record?.title || row?.description || record?.description || item?.title || null, ...(plain ? planOf(cwd, code) : { plan: null }) };
}
