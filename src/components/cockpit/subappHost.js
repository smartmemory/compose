/**
 * subappHost.js — COMP-SUBAPP-HOST-1: the one host object every mounted sub-app receives (contract:
 * `contracts/subapp-host.schema.json`). Pure, no React: App builds it here, the Stratum, Cadence and Wiki views pass it to
 * their package provider (`<DataClientProvider host>` / `<WikiDataProvider host>`), and each package reads it with `useHost()`.
 *
 * Why a provider prop and not a Compose context: the packages cannot import Compose, and their provider is the one
 * context their screens already read, so the host rides in it and the standalone shells (no host) are untouched.
 */
import { itemFeatureCode } from './focusedFeature.js';

/** The selection fields each room filters by, in the order its chip names them. */
export const ROOM_SCOPE = {
  stratum: ['featureCode'],
  cadence: ['unit', 'featureCode', 'lane'],
  wiki: ['featureCode'],
};

const str = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/**
 * The selection: the selected item's feature, else the explicitly focused one (a session's feature never filters,
 * as `filterFeatureCode` rules for project views); the open project graph's lane; a unit when a surface selects one.
 * Empty fields are left out, so `{}` means nothing is selected.
 */
export function selectionOf({ selectedItem, focusedFeature, lane, unit } = {}) {
  const sel = {};
  const featureCode = str(itemFeatureCode(selectedItem)) ?? str(focusedFeature);
  if (featureCode) sel.featureCode = featureCode;
  if (str(lane)) sel.lane = str(lane);
  if (str(unit)) sel.unit = str(unit);
  return sel;
}

/** The host object (contract `subapp-host`). `authMode` is wsFetch's `getAuthMode()`; `attention` the sink's `publish`; `workspace` the workspace provider's `{id, root}` (COMP-SUBAPP-HOST-WORKSPACE-1). */
export function buildSubappHost({ selectedItem, focusedFeature, lane, unit, authMode = 'cockpit', attention, workspace }) {
  const host = {
    selection: selectionOf({ selectedItem, focusedFeature, lane, unit }),
    auth: { mode: authMode === 'mobile-paired' ? 'mobile-paired' : 'cockpit', credentials: 'data-client' },
    attention,
  };
  // 306b: only a workspace that has an id; never an empty object or an invented id. `source` is not part of the contract.
  if (typeof workspace?.id === 'string' && workspace.id) {
    host.workspace = { id: workspace.id };
    if (typeof workspace.root === 'string' && workspace.root) host.workspace.root = workspace.root;
  }
  return host;
}

/**
 * The ops lane Cadence's belt knows for a host lane (the project model's lane id: `compose`, `ops:forge`, `choir`, or a
 * SmartMemory lane), or null when it has none (then Cadence gets no lane filter). With no configured model the legacy
 * lanes already are ops lanes, so the lane passes through. Two projects can each own a lane id: with `project` (the focused
 * project's name) the id resolves inside that project first. With no project, or none of its ops lanes holding the id, the
 * first owner across projects wins as before, and an id more than one project owns logs a WARNING naming them.
 */
export function opsLaneOf(model, lane, project = null, warn = (m) => console.warn(m)) {
  const id = str(lane);
  if (!id) return null;
  if (!(model?.configured === true && Array.isArray(model.projects))) return id;
  if (id.startsWith('ops:')) return str(id.slice(4));
  const index = model.laneIndex ?? {};
  const owners = Object.keys(index).filter((ops) => index[ops]?.laneIds?.includes(id));
  const focused = str(project);
  const inProject = focused ? owners.filter((ops) => index[ops]?.project === focused) : [];
  if (inProject.length) return inProject[0];
  const projects = [...new Set(owners.map((ops) => index[ops]?.project))];
  if (projects.length > 1) warn(`opsLaneOf: lane "${id}" is owned by ${projects.length} projects (${projects.join(', ')}) and no focused project holds it, using ${owners[0]} from ${projects[0]}`);
  return owners[0] ?? (index[id] ? id : null);
}

/** `selection` narrowed to the fields `room` filters by, so what its provider gets is exactly what its chip names. */
export function roomSelection(selection, room) {
  const sel = {};
  for (const key of ROOM_SCOPE[room] ?? []) {
    const value = str(selection?.[key]);
    if (value) sel[key] = value;
  }
  return sel;
}

/** The first selection field `room` filters by, as `{key, value}`, or null when the selection holds none of them. */
export function roomScope(selection, room) {
  for (const key of ROOM_SCOPE[room] ?? []) {
    const value = str(selection?.[key]);
    if (value) return { key, value };
  }
  return null;
}

const SCOPE_WORD = { featureCode: '', lane: 'lane ', unit: 'unit ' };
/** The chip's words: `filtered to COMP-TUI-4`, `filtered to unit X-1`, `filtered to lane ops`. */
export const scopeLabel = (scope) => (scope ? `filtered to ${SCOPE_WORD[scope.key] ?? ''}${scope.value}` : '');

/** The same host with nothing selected: what a room shows after its chip's clear. */
export const withoutSelection = (host) => (host ? { ...host, selection: {} } : host);

const isRow = (r) => !!r && typeof r === 'object'
  && ['key', 'kind', 'title', 'sourceLabel'].every((k) => typeof r[k] === 'string' && r[k] !== '')
  && (r.severity === 'critical' || r.severity === 'warn');

/**
 * The attention sink (the host's `attention`). Each publisher (`source`) owns one current list of inbox rows
 * (notifyLogic.js row type, contract `#/definitions/inboxRow`); a publish replaces that source's list, `[]` clears it.
 * A malformed row is dropped with one WARNING naming the source and how many, never silently. Row 307 makes the inbox read it.
 * COMP-SUBAPP-ATTENTION-1: a third argument `{unavailable: '<label>'}` says the source could not be read. It is never "no rows":
 * the label shows in the inbox's unknown list, and with `rows` null the source's last good list stays (stale, so marked);
 * with a list it replaces as usual. Any publish without the label clears the mark, so `publish(source, [])` removes a source.
 * COMP-SUBAPP-ATTENTION-FU-1: `readState().answered` names the sources that have published a list and not been retired, so a
 * reader can tell a source that answered with no rows from one that never ran (or was stopped): `retire(source)` drops it.
 * COMP-SUBAPP-ATTENTION-FU-2: an answer is per source AND scope. A publish carries `{scope}` (Compose: the workspace id; Stratum:
 * none), and `answered` holds one `{source, scope, at}` per source: the scope and time (`now()`, epoch ms) of its CURRENT list.
 * A list for another scope replaces it, so it never stands as an answer for the scope it replaced.
 */
export function createAttentionSink({ warn = console.warn, now = () => Date.now() } = {}) {
  const bySource = new Map();
  const downBySource = new Map();
  const earlierBySource = new Map();
  const answered = new Map();
  const listeners = new Set();
  let snapshot = [];
  let state = { rows: snapshot, unavailable: [], answered: [] };
  const publish = (source, rows, { unavailable = null, scope = null, earlier = null } = {}) => {
    if (typeof source !== 'string' || source === '') { warn('[subapp-host] attention publish without a source name; rows dropped'); return; }
    const down = typeof unavailable === 'string' && unavailable !== '' ? unavailable : null;
    if (down) downBySource.set(source, down); else downBySource.delete(source);
    if (!(down && rows == null)) {
      const list = Array.isArray(rows) ? rows : [];
      const good = list.filter(isRow);
      // Older approvals belong to the same snapshot, without becoming new alerts.
      if (Array.isArray(earlier) && earlier.length) earlierBySource.set(source, earlier.filter(isRow));
      else earlierBySource.delete(source);
      if (good.length !== list.length || !Array.isArray(rows)) warn(`[subapp-host] ${source}: ${Array.isArray(rows) ? list.length - good.length : 'a non-list of'} attention rows dropped (not inbox rows)`);
      if (good.length) bySource.set(source, good); else bySource.delete(source);
    }
    if (Array.isArray(rows)) answered.set(source, { source, scope: typeof scope === 'string' && scope !== '' ? scope : null, at: now() });
    rebuild();
  };
  const rebuild = () => {
    snapshot = [...bySource.values()].flat();
    const earlier = [...earlierBySource.values()].flat();
    state = { rows: snapshot, unavailable: [...new Set(downBySource.values())], answered: [...answered.values()],
      ...(earlier.length && { earlier }) };
    for (const fn of listeners) fn(snapshot);
  };
  /** A source that went away: no longer "answered" (its rows and unavailable mark go too). */
  const retire = (source) => {
    bySource.delete(source);
    earlierBySource.delete(source);
    downBySource.delete(source);
    answered.delete(source);
    rebuild();
  };
  return {
    publish,
    retire,
    /** Every source's current rows, one flat list (a stable array between publishes). */
    read: () => snapshot,
    /** `{rows, unavailable, answered}`: `read()`, the labels of the sources marked unavailable, and `{source, scope, at}` for each source that has answered (a stable object between publishes). */
    readState: () => state,
    /** `fn(rows)` after each publish; returns the unsubscribe. */
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

/** Compose's one sink: the host's `attention` is its `publish`. */
export const attentionSink = createAttentionSink();
