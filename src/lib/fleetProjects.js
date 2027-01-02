/**
 * fleetProjects.js — the Fleet room's PROJECTS list and the Process lane selection (COMP-COCKPIT-FLEET-PROJECTS-1).
 *
 * The saved order arrives with GET /api/process (`fleet: {known, projects}`, read by processPoller.js); this module
 * holds what the two consumers share on top of it: the lane picked for the KPI tiles (the sidebar row and the
 * comparison column header set the same value) and the optimistic order while a POST /api/fleet/projects is in
 * flight. A failed POST rolls back to the last confirmed order and leaves a visible error line.
 *
 * COMP-COCKPIT-FLEET-PROJECTS-2: the list shows in every room. In the project rooms a row opens that lane's Compose
 * project (GET /api/fleet/roots, `useFleetRoots`) through the cockpit's one project switch; a lane with no project
 * opens nothing and the room says so (`selectProjectLane`).
 *
 * COMP-COCKPIT-PROJECT-MODEL-1: when the server has the project model (GET /api/projects `configured: true`), the lists
 * show projects with their lanes and modules nested, and a lane opens its project's merged graph (`openProjectGraph`,
 * `?project=&lane=` in the URL) instead of switching the cockpit. Project reads use plain `fetch`, never `wsFetch`:
 * they carry no X-Compose-Workspace-Id and never call /api/project/switch. Writing rooms still bind one module through
 * the existing switch, and only on an explicit click (the selector's module rows). Unconfigured: everything as before.
 */
import { useEffect, useState } from 'react';
import { wsFetch } from './wsFetch.js';
import { PROJECT_ROOMS } from '../../lib/view-keys.js';

export const FLEET_PROJECTS_URL = '/api/fleet/projects';
export const FLEET_ROOTS_URL = '/api/fleet/roots';
export const PROJECTS_URL = '/api/projects';

/** The rooms whose data belongs to one Compose project: there the left bar switches the project. One home: lib/view-keys.js (RIBBON-TOP-1). */
export { PROJECT_ROOMS };

/**
 * What tells a project from the others that carry its name, in words: the nearest folder above it that no other one is
 * in ("in work"). Null when its name is its own. `others` = [{name, root}], itself included or not.
 */
export function projectPlace(name, root, others) {
  const up = (path) => String(path ?? '').split(/[\\/]/).filter(Boolean).slice(0, -1).reverse();
  const twins = others.filter((o) => o.root && o.root !== root && String(o.name).toLowerCase() === String(name).toLowerCase());
  if (!root || !twins.length) return null;
  const own = up(root);
  const at = own.findIndex((folder, i) => twins.every((o) => up(o.root)[i] !== folder));
  return `in ${own[at] ?? own[0] ?? 'the top folder'}`;
}

/** `project` in a project room (a row opens that lane's project), else `lane` (a row picks the Process lane). */
export function projectsModeFor(room) {
  return PROJECT_ROOMS.includes(room) ? 'project' : 'lane';
}

const subscribers = new Set();
const initial = () => ({ picked: null, override: undefined, confirmed: undefined, saveError: null, settled: false });
let state = initial();
let chain = Promise.resolve();
let latest = 0;

function emit(patch) {
  state = { ...state, ...patch };
  for (const fn of subscribers) fn(state);
}

/** The lanes to show, in order: `known` itself when no order is saved, else the saved names the builder still knows. */
export function orderLanes(known, saved) {
  const k = Array.isArray(known) ? known : [];
  return Array.isArray(saved) ? saved.filter((n) => k.includes(n)) : k;
}

// Envelopes (`fleet` objects) a render saw before the last save was confirmed. One that is not in here arrived after the
// save, so what it carries is newer than the saved order (another tab, a hand edit) and wins over the override.
let seenBeforeSave = new WeakSet();
let clearScheduled = false;
// Bumped when a save starts and again when it is confirmed. A GET that spans a bump was answered by a server that may not
// have seen the save yet, so its envelope is no fresher than the ones a render already saw.
let saveEpoch = 0;

export const fleetSaveEpoch = () => saveEpoch;

/** The poller calls this with the epoch it read before sending the request: a response that spans a save is old news. */
export function noteFleetResponse(fleet, epochAtRequest) {
  if (epochAtRequest !== saveEpoch && fleet && typeof fleet === 'object') seenBeforeSave.add(fleet);
}

const sameOrder = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((n, i) => n === b[i]);

/**
 * The saved order in effect: the optimistic one while set, else the server's (null = no key = every lane). A confirmed
 * save's override ends at the first envelope fetched after it (it matches the saved order, or it is newer and wins).
 */
export function effectiveOrder(fleet, s = state) {
  const server = Array.isArray(fleet?.projects) ? fleet.projects : null;
  if (!s.settled && fleet && typeof fleet === 'object') seenBeforeSave.add(fleet);
  if (s.override === undefined) return server;
  if (!s.settled) return s.override;
  const newer = fleet && typeof fleet === 'object' && !seenBeforeSave.has(fleet);
  if (!newer && !sameOrder(server, s.override)) return s.override;
  if (!clearScheduled) {
    clearScheduled = true;
    queueMicrotask(() => { clearScheduled = false; if (state.settled) emit({ override: undefined, settled: false }); });
  }
  return server;
}

/** The lane the KPI tiles show: the picked one when it is a shown builder column, else the first shown. */
export function pickLane(shown, picked) {
  return shown.includes(picked) ? picked : shown[0] ?? null;
}

export function setPickedLane(name) {
  emit({ picked: name });
}

/**
 * Save a new order: shown at once, POSTed in sequence (a later click never overtakes an earlier one), rolled back
 * to the last confirmed order with `saveError` set when the POST fails.
 */
export function saveFleetProjects(projects) {
  saveEpoch += 1;
  emit({ override: projects, saveError: null, settled: false });
  const seq = ++latest;
  chain = chain.then(async () => {
    try {
      const res = await wsFetch(FLEET_PROJECTS_URL, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projects }),
      });
      let body = null;
      try { body = await res.json(); } catch { /* no body */ }
      if (!res.ok) throw new Error(body?.error ?? `save failed (${res.status})`);
      saveEpoch += 1;
      // the latest save confirmed: nothing is left to fail, so an earlier save's error line goes
      emit(seq === latest ? { confirmed: projects, override: projects, saveError: null, settled: true } : { confirmed: projects });
    } catch (error) {
      emit({ override: state.confirmed, settled: false, saveError: `Not saved: ${String(error?.message ?? error)}` });
    }
  });
  return chain;
}

/** React hook: the shared `{picked, override, confirmed, saveError}`. */
export function useFleetProjects() {
  const [snap, setSnap] = useState(state);
  useEffect(() => {
    subscribers.add(setSnap);
    setSnap(state);
    return () => { subscribers.delete(setSnap); };
  }, []);
  return snap;
}

/**
 * A project-room row click: `{switchTo: root}` when the lane has a Compose project, else `{noProject: lane}` (the
 * room shows "No Compose project for <lane>", never the bound project's data). An unloaded roots map counts as none.
 */
export function selectProjectLane(lane, roots) {
  const r = roots?.[lane];
  return r?.root && r.hasCompose ? { switchTo: r.root, noProject: null } : { switchTo: null, noProject: lane };
}

/**
 * A project-room row click as a decision: what the room shows afterwards. `switchProject(root)` resolves false when the
 * cockpit's switch refused or failed, so the old room stays and the row says so (`refused` names the lane).
 * `noProjectLane: undefined` means "leave it as it is".
 */
export async function selectProjectRow({ lane, root, projectRoot, switchProject }) {
  if (!root) return { noProjectLane: lane, refused: null };
  if (root === projectRoot) return { noProjectLane: null, refused: null };
  const switched = await switchProject(root);
  return switched === false ? { noProjectLane: undefined, refused: lane } : { noProjectLane: null, refused: null };
}

let rootsState = { roots: null, error: null };
let rootsLoad = null;
const rootsSubscribers = new Set();

function loadRoots() {
  rootsLoad ??= (async () => {
    try {
      const res = await wsFetch(FLEET_ROOTS_URL);
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error ?? `roots route ${res.status}`);
      rootsState = { roots: body.roots ?? {}, error: body.error ?? null };
      if (rootsState.error) rootsLoad = null; // a 200 that carries a config error is not a final answer: a remount reads again
    } catch (error) {
      rootsState = { roots: {}, error: String(error?.message ?? error) };
      rootsLoad = null; // the next mount tries again
    }
    for (const fn of rootsSubscribers) fn(rootsState);
  })();
  return rootsLoad;
}

/** React hook: `{roots, error}` from GET /api/fleet/roots, fetched once per page while `enabled`. */
export function useFleetRoots(enabled = true) {
  const [snap, setSnap] = useState(rootsState);
  useEffect(() => {
    if (!enabled) return undefined;
    rootsSubscribers.add(setSnap);
    setSnap(rootsState);
    if (rootsState.roots === null || rootsState.error) loadRoots();
    return () => { rootsSubscribers.delete(setSnap); };
  }, [enabled]);
  return snap;
}

// ── COMP-COCKPIT-PROJECT-MODEL-1 ───────────────────────────────────────────────────────────────────────────────

let modelState = { model: null, error: null };
let modelLoad = null;
const modelSubscribers = new Set();

/** Plain fetch on purpose: a project read must not carry the workspace header (wsFetch adds it). */
async function getJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  let body = null;
  try { body = await res.json(); } catch { /* no body */ }
  if (!res.ok) throw new Error(body?.error ?? `${url} ${res.status}`);
  return body ?? {};
}

function loadModel() {
  modelLoad ??= (async () => {
    try {
      modelState = { model: await getJson(PROJECTS_URL), error: null };
    } catch (error) {
      modelState = { model: null, error: String(error?.message ?? error) };
      modelLoad = null;
    }
    for (const fn of modelSubscribers) fn(modelState);
  })();
  return modelLoad;
}

/** React hook: `{model, error}` from GET /api/projects, fetched once per page. `model.configured` false = legacy lists. */
export function useProjectModel(enabled = true) {
  const [snap, setSnap] = useState(modelState);
  useEffect(() => {
    if (!enabled) return undefined;
    modelSubscribers.add(setSnap);
    setSnap(modelState);
    if (modelState.model === null) loadModel();
    return () => { modelSubscribers.delete(setSnap); };
  }, [enabled]);
  return snap;
}

/** True when the server answered with the project model (not the legacy fleet path, not an old server). */
export const modelConfigured = (model) => model?.configured === true && Array.isArray(model.projects);

/** `?lane=ops:<opsLane>`: the shared ops row (every module of that ops lane), distinct from one lane's own id. */
export const OPS_PREFIX = 'ops:';

/** The project and lane an ops lane belongs to: `{project, lane, label}` or null (unassigned / no model). An ops lane
 *  shared by several lanes gets `ops:<opsLane>`; a single lane keeps its own id. */
export function laneTarget(laneIndex, opsLane) {
  const e = laneIndex?.[opsLane];
  if (!e) return null;
  const lane = (e.laneIds?.length ?? 0) > 1 ? `${OPS_PREFIX}${opsLane}` : e.laneIds?.[0] ?? null;
  return { project: e.project, lane, label: e.label ?? e.project };
}

/** `{opsLane: {project, lane, label}}` for the Day and Process lane chips; `{}` while the model is absent or unconfigured. */
export function laneChips(model) {
  if (!modelConfigured(model)) return {};
  return Object.fromEntries(Object.keys(model.laneIndex || {}).map((l) => [l, laneTarget(model.laneIndex, l)]));
}

const readFocus = () => {
  if (typeof window === 'undefined') return null;
  const q = new URLSearchParams(window.location.search);
  const project = q.get('project');
  return project ? { project, lane: q.get('lane') || null } : null;
};
let focus = readFocus();
const focusSubscribers = new Set();

function writeFocusUrl(f) {
  if (typeof window === 'undefined') return;
  const q = new URLSearchParams(window.location.search);
  if (f) { q.set('project', f.project); if (f.lane) q.set('lane', f.lane); else q.delete('lane'); } else { q.delete('project'); q.delete('lane'); }
  const s = q.toString();
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${s ? `?${s}` : ''}${window.location.hash}`);
}

/** Open a project's merged graph, optionally focused on one lane. The App moves to the Roadmap graph when this changes. */
export function openProjectGraph(project, lane = null) {
  focus = project ? { project, lane: lane ?? null, at: Date.now() } : null;
  writeFocusUrl(focus);
  for (const fn of focusSubscribers) fn(focus);
}

/** In the project menu: the row of another project with a store of its own switches to it. */
export const switchesProject = (p, projectRoot) => !!projectRoot && projectRoot !== p.root && !!p.hasStore;

/**
 * A project's own name was picked. While the cockpit is bound to one of that project's modules this is the way back: the
 * cockpit switches to the project first (page, header and server together), then its graph opens, since a switch closes any
 * open graph. A refused switch opens nothing and answers false. With `switchProjects` (the project menu) another project
 * with a store is switched to as well, without its graph. In every other case it stays a plain read, never a switch.
 */
export async function openProject(p, { projectRoot = null, onSwitch = null, switchProjects = false } = {}) {
  const inModule = !!projectRoot && projectRoot !== p.root && (p.modules ?? []).some((m) => m.realpath === projectRoot);
  if (inModule && p.hasStore && onSwitch && (await onSwitch(p.root)) === false) return false;
  if (!inModule && switchProjects && onSwitch && switchesProject(p, projectRoot)) return !!(await onSwitch(p.root));
  openProjectGraph(p.name);
  return true;
}

export function closeProjectGraph() { openProjectGraph(null); }

/** React hook: the open project graph `{project, lane}` or null (the Roadmap graph shows the bound workspace). */
export function useProjectFocus() {
  const [snap, setSnap] = useState(focus);
  useEffect(() => {
    focusSubscribers.add(setSnap);
    setSnap(focus);
    return () => { focusSubscribers.delete(setSnap); };
  }, []);
  return snap;
}

/** One project's merged graph (GET /api/projects/:name/graph). Plain fetch: no workspace header, no switch. */
export function fetchProjectGraph(name, lane) {
  const q = lane ? `?lane=${encodeURIComponent(lane)}` : '';
  return getJson(`${PROJECTS_URL}/${encodeURIComponent(name)}/graph${q}`);
}

/** DOC-LINKS on the merged graph: the item's doc, read from its owning module. */
export function fetchProjectDoc(name, id) {
  return getJson(`${PROJECTS_URL}/${encodeURIComponent(name)}/doc?id=${encodeURIComponent(id)}`);
}

/** Test seam (called by resetProcessPoller): forget the selection, any unsaved order, the roots map and the model. */
export function resetFleetProjects() {
  state = initial();
  seenBeforeSave = new WeakSet();
  clearScheduled = false;
  chain = Promise.resolve();
  rootsState = { roots: null, error: null };
  rootsLoad = null;
  modelState = { model: null, error: null };
  modelLoad = null;
  focus = readFocus();
}
