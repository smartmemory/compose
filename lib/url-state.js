/**
 * url-state.js — the cockpit URL as a pure function of {view, pane, ribbonHash} (COMP-COCKPIT-URL-SYNC-1).
 *
 * The shell pushes `?view=<key>[&pane=<key>]` on every tab or pane change and reads the same two params back on load and
 * on `popstate`. The ribbon window lives in the hash and belongs to the Day view only: a URL for any other view carries no
 * hash. Other query params (anything the shell does not own) pass through untouched. Pure: no React, no `window`.
 * COMP-USABILITY-S2-ONE-ROADMAP-ONE-ADDRESS: the Roadmap room's Map place rides the URL too, and only here (no second copy):
 * `node=<level>:<id>` is the row the place points at (set by a task click, Day's "Roadmap entry" or a pasted link, never by
 * opening or closing a row; a task there means its record panel is open) and one `open=<level>:<id>` per expanded row, in the
 * order they were opened. The level is part of the name because a feature and its task can share an id.
 * The two params ride along on every Roadmap room view (Map, Graph, List), so a Graph -> Map switch
 * keeps the place, and are dropped on any other view.
 * COMP-USABILITY-S4-UNITS-OPEN-WHERE-YOU-ARE: `unit=<id>` names a unit whose record panel is open over the view, on ANY view
 * (Day's block panel writes it too). It belongs to the view it was opened on: a write that keeps the view keeps it, a write
 * that changes the view drops it unless the caller names one, so Back from the Cadence board returns with the panel open.
 * COMP-USABILITY-S6-BLOCK-PANEL: `block=<id>` is Day's roadmap-block filter (the Map's block panel "Show on Day" writes it).
 * It belongs to Day only: parsed on Day (or an unnamed view, Day on load), dropped on any other view; Day's other
 * parameters (`proj=`, the ribbon hash) are untouched by it.
 */
import { clearDecision } from './decision-place.js';
import { clearMonitor } from './monitor-location.js';
import { clearFlow } from './flow-location.js';
import { canonicalView, INITIATIVE_PARAMS, isViewKey, OVERVIEW_PAGE_PARAM } from './view-keys.js';

/** COMP-OVERVIEW-1: the one view that owns `tab=<page>` (its own pushState writes it; any other view drops it). */
export const OVERVIEW_VIEW = 'first';

/** History resolves a path starting with two slashes as a different host.
 * Clean the entry once, before any room reuses the pathname for its links. */
export function normalizeEntryAddress({ location, history }) {
  if (!location.pathname.startsWith('//')) return;
  const url = new URL(location.href);
  url.pathname = url.pathname.replace(/^\/{2,}/, '/');
  history.replaceState(history.state, '', url.href);
}

/** The one view that owns the `#ribbon.` hash. */
export const RIBBON_VIEW = 'day';

/** Views whose pane is controlled by the shell and so named in the URL, with the legal pane keys. */
// COMP-UI-LINKS-3: the Wiki's eight panes are named too (WikiView.jsx PANES; test/url-state.test.js pins the two lists equal).
export const URL_PANES = {
  sessions: ['sessions', 'fleet'],
  wiki: ['search', 'graph', 'area', 'feature', 'decisions', 'sources', 'ledger', 'full'],
};

/** The row levels of the roadmap Map, top to bottom. */
export const MAP_LEVELS = ['block', 'feature', 'task'];
/** The views that carry the Map place (the Roadmap room's three sub-tabs). */
export const MAP_PLACE_VIEWS = ['roadmap-map', 'graph', 'tree'];

/** `<level>:<id>` -> `{ level, id }`, or null when the level is not a Map level or the id is empty. Ids may hold `:`. */
export function parseRowKey(text) {
  if (typeof text !== 'string') return null;
  const at = text.indexOf(':');
  const level = text.slice(0, at);
  const id = text.slice(at + 1);
  return at > 0 && MAP_LEVELS.includes(level) && id ? { level, id } : null;
}

/** `{ level, id }` -> `<level>:<id>` (the same key the Map uses for a row). */
export const rowKey = (row) => `${row.level}:${row.id}`;

const hasPane = (view, pane) => Object.hasOwn(URL_PANES, view) && URL_PANES[view].includes(pane);

/**
 * Parse a location. `view` is null when the URL names no view; `pane` is null unless it is legal for that view;
 * `ribbonHash` is the hash kept verbatim only when `isRibbonHash(hash)` and the view is Day (or unnamed, Day on load).
 */
export function parseUrl(search, hash, isRibbonHash) {
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  const v = canonicalView(params.get('view'));
  const view = isViewKey(v) ? v : null;
  const pane = view && hasPane(view, params.get('pane')) ? params.get('pane') : null;
  const keep = typeof isRibbonHash === 'function' && isRibbonHash(hash) && (view === null || view === RIBBON_VIEW);
  const out = { view, pane, ribbonHash: keep ? hash : '' };
  const unit = params.get('unit');
  if (unit) out.unit = unit; // named only when present, like the Map place
  const block = params.get('block');
  if (block && (view === null || view === RIBBON_VIEW)) out.block = block;
  if (!MAP_PLACE_VIEWS.includes(view)) return out;
  const node = parseRowKey(params.get('node'));
  const seen = new Set();
  const open = params.getAll('open').map(parseRowKey).filter((r) => r && !seen.has(rowKey(r)) && seen.add(rowKey(r)));
  // the Map place is named only when present, so a URL without one parses exactly as before
  if (node) out.node = node;
  if (open.length) out.open = open;
  return out;
}

// Take List into the reader only from an active canonical roadmap. The tracker
// owns plain tree links, classic tools, and workspace item actions.
export function recordsList(params) {
  const view = params.get('view');
  if (view === 'tree') return params.get('rmTools') === 'records';
  // A newly opened Map has no rm until the first interaction. Its List is
  // still Records. Never assign unscoped selection fields to this project.
  const scoped = params.get('rm') || ![...params.keys()].some(key => key.startsWith('rm_'));
  return (view === 'roadmap-map' || view === 'graph') && !!scoped &&
    !params.has('node') && !params.has('open') && !params.has('rmTools');
}

// Do not rebind a pasted or stale selection to an unrelated workspace.
export function showRecords(params, workspace) {
  if (params.get('rm') !== workspace) {
    for (const key of [...params.keys()]) if (key.startsWith('rm_')) params.delete(key);
  }
  if (params.get('rm_tab') === 'history') restoreRecordGroup(params);
  params.set('rmTools', 'records');
  if (workspace) params.set('rm', workspace);
  params.set('rm_tab', 'list');
}

function restoreRecordGroup(params) {
  if (params.get('rm_recordGroup')) params.set('rm_group', params.get('rm_recordGroup'));
  else params.delete('rm_group');
  params.delete('rm_recordGroup');
}

/**
 * `?query#hash` for a state, starting from the current `search` so foreign params survive.
 * The Map place: on a Roadmap room view, `node` / `open` given (null / [] clears) replace the URL's; left undefined, the URL's
 * place is kept (a sub-tab switch). On any other view both are dropped.
 * `unit` given (null / '' clears) replaces the URL's; left undefined, it is kept only while the view stays the same.
 * `block` (Day only): given (null / '' clears) replaces the URL's; left undefined, kept on Day; dropped on any other view.
 */
export function buildUrl({ view, pane, ribbonHash, node, open, unit, block }, search = '') {
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  const sameView = canonicalView(params.get('view')) === view;
  if (!sameView) {
    for (const key of ['liveLook','liveHour','liveDay','liveLane','liveList','lessonsLane','lessonsTrend','learnSection','modelComparisons','learnFrom','learnTo']) params.delete(key);
  }
  if (unit !== undefined) { if (typeof unit === 'string' && unit) params.set('unit', unit); else params.delete('unit'); }
  else if (!sameView) params.delete('unit');
  // A room or sub-tab click must open the requested surface. In particular, Work's
  // monitor/plan tab must not mask Map or Graph. A pasted or restored URL keeps its own state.
  const records = view === 'tree' && recordsList(params);
  if (!sameView && params.get('rmTools') === 'records') params.delete('rmTools');
  if (!sameView && params.has('view') && (view === 'roadmap-map' || view === 'graph' || records)) {
    const tab = params.get('rm_tab');
    if ((tab === 'work' || tab === 'activity') && params.get('rm_watch')) params.set('rm_item', params.get('rm_watch'));
    if (tab === 'history') restoreRecordGroup(params);
    if (tab === 'history' && !params.get('rm_item') && params.get('rm_feature')) params.set('rm_item', params.get('rm_feature'));
    for (const key of ['rmTools', 'rm_tab', 'rm_find', 'rm_scale', 'rm_center', 'rm_lens', 'rm_source', 'rm_dest']) params.delete(key);
    if (view === 'roadmap-map') params.delete('rm_cluster');
    if (records) showRecords(params, params.get('rm'));
  }
  params.set('view', view);
  if (view !== RIBBON_VIEW) params.delete('block');
  else if (block !== undefined) { if (typeof block === 'string' && block) params.set('block', block); else params.delete('block'); }
  if (view !== OVERVIEW_VIEW) {
    clearDecision(params);
    clearFlow(params);
    clearMonitor(params);
    params.delete(OVERVIEW_PAGE_PARAM); // COMP-OVERVIEW-1: the Overview page belongs to the Overview only
    for (const name of INITIATIVE_PARAMS) params.delete(name); // COMP-INITIATIVE-PATHS: so does its initiative pick
  }
  if (hasPane(view, pane)) params.set('pane', pane); else params.delete('pane');
  if (!MAP_PLACE_VIEWS.includes(view)) { params.delete('node'); params.delete('open'); }
  else {
    if (node !== undefined) { if (node && parseRowKey(rowKey(node))) params.set('node', rowKey(node)); else params.delete('node'); }
    if (open !== undefined) {
      params.delete('open');
      for (const r of open ?? []) if (parseRowKey(rowKey(r))) params.append('open', rowKey(r));
    }
  }
  const q = params.toString().replace(/%3A/gi, ':'); // `:` is legal in a query: keep `node=task:ID` readable
  return `${q ? `?${q}` : ''}${view === RIBBON_VIEW && ribbonHash ? ribbonHash : ''}`;
}

/** True when the location already names exactly this view and pane (the hash never counts: the ribbon writer owns it). */
export function sameUrlState(search, state) {
  const cur = parseUrl(search, '', null);
  return cur.view === state.view && cur.pane === (hasPane(state.view, state.pane) ? state.pane : null);
}
