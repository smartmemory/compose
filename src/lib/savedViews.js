/**
 * savedViews.js: named views of one project, kept in this browser tab (COMP-ROOM-PROJECT, R01).
 *
 * A view is a copy of what the tab already keeps: the address, the filters (formDraft.js), the Decisions list and the Stratum
 * runs, plus what the shell hands over (`shell`: selection, item filters, Ideas filters, last panes; cockpit/useSavedViews.js).
 * Only filters are copied: text typed into a form shares their store and never enters a view.
 *
 * 1. The kept views: readViews, keepView, updateView, removeView
 * 2. The place itself: takePlace, restorePlace
 */
import { draftSlot, dropDraft, keptFilters, readDraft, restoreFilters, saveDraft } from './formDraft.js';
import { keepRuns, readRuns } from '../components/cockpit/runsMemory.js';

export const NAME_MAX = 105;

// ---- 1. The kept views --------------------------------------------------------------------------------------------------
const keyOf = (workspace) => 'compose:saved-views:' + workspace;
const words = (v) => typeof v === 'string' && v.trim() !== '';
const usable = (v, workspace) => !!v && words(v.id) && words(v.name) && v.workspace === workspace
  && typeof v.address === 'string' && /^([?#]|$)/.test(v.address) && Array.isArray(v.filters);

// A damaged list is different from an empty one. Never overwrite it on a
// subsequent save. Preserve entries outside this drawer when editing one.
const unreadable = 'Could not read saved views in this tab. Nothing changed.';
function stored(workspace) {
  if (!workspace) return null;
  try {
    const list = JSON.parse(sessionStorage.getItem(keyOf(workspace)) ?? '[]');
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

/** Newest first. A damaged entry, or one of another project, is left out of the drawer. */
export function savedList(workspace) {
  const list = stored(workspace);
  return list ? { views: list.filter(v => usable(v, workspace)) } : { views: [], error: unreadable };
}

export function readViews(workspace) {
  return savedList(workspace).views;
}

function write(workspace, list) {
  try {
    sessionStorage.setItem(keyOf(workspace), JSON.stringify(list));
    return null;
  } catch (error) {
    console.warn(`[compose] saved views not written: ${error?.name ?? 'error'}`);
    return 'Not saved: this browser cannot keep more in this tab.';
  }
}

/** A name error belongs on the input. Other refusals concern the project or tab. */
export function keepView(workspace, typed, place) {
  const name = String(typed ?? '').trim().slice(0, NAME_MAX);
  if (!name) return { error: 'Enter a view name.', field: true };
  if (!workspace || place?.workspace !== workspace) return { error: 'Not saved: the project is not known yet.' };
  const list = stored(workspace);
  if (!list) return { error: unreadable };
  if (list.some((v) => usable(v, workspace) && v.name.toLowerCase() === name.toLowerCase())) return { error: 'A view with this name already exists. Enter another name.', field: true };
  const view = { ...place, id: crypto.randomUUID(), name, savedAt: new Date().toISOString() };
  const error = write(workspace, [view, ...list]);
  return error ? { error } : { view };
}

/** Only replace the exact view the person selected. A removed view stays removed. */
export function updateView(workspace, previous, place) {
  if (!workspace || previous?.workspace !== workspace || place?.workspace !== workspace)
    return { error: 'The project changed. Nothing was updated.' };
  const list = stored(workspace);
  if (!list) return { error: unreadable };
  const matches = list.filter(v => usable(v, workspace) && v.id === previous.id);
  if (matches.length !== 1 || JSON.stringify(matches[0]) !== JSON.stringify(previous))
    return { error: 'This view changed or was removed. Check the list and try again.' };
  const view = { ...place, id: previous.id, name: previous.name, savedAt: new Date().toISOString() };
  if (!usable(view, workspace)) return { error: 'This location cannot be saved. Nothing changed.' };
  const error = write(workspace, list.map(v => v === matches[0] ? view : v));
  return error ? { error } : { view };
}

export function removeView(workspace, id) {
  const list = stored(workspace);
  if (!list) return { error: unreadable };
  const error = write(workspace, list.filter(v => !usable(v, workspace) || v.id !== id));
  return error ? { error } : {};
}

// ---- 2. The place itself --------------------------------------------------------------------------------------------------
/** The address without the project graph another room's link still carries. */
function addressOf(view) {
  const params = new URLSearchParams(window.location.search);
  if (view !== 'graph') { params.delete('project'); params.delete('lane'); }
  const q = params.toString().replace(/%3A/gi, ':');
  return (q ? '?' + q : '') + window.location.hash;
}

/** What the tab shows now. `root` is the project's folder, which the Decisions list is kept under. */
export function takePlace({ workspace, root, view }) {
  const reader = window.history.state?.wikiReader;
  return {
    workspace,
    address: addressOf(view),
    reader: reader ?? null, // which Wiki document is open
    filters: keptFilters(workspace),
    decisions: readDraft(draftSlot(root, 'decisions')),
    runs: readRuns(workspace),
  };
}

/** Put a view's filters back. Every room of the project gets the ones it had when the view was saved. */
export function restorePlace(view, root) {
  const slot = draftSlot(root, 'decisions');
  if (view.decisions) saveDraft(slot, view.decisions, 'kept');
  else dropDraft(slot);
  if (view.runs) keepRuns(view.workspace, view.runs);
  restoreFilters(view.workspace, view.filters);
}
