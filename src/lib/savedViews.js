/**
 * savedViews.js: named views of one project, kept in this browser tab (COMP-ROOM-PROJECT, R01).
 *
 * A view is a copy of what the tab already keeps: the address, the filters (formDraft.js), the Decisions list and the Stratum
 * runs, plus what the shell hands over (`shell`: selection, item filters, Ideas filters, last panes; cockpit/useSavedViews.js).
 * Only filters are copied: text typed into a form shares their store and never enters a view.
 *
 * 1. The kept views: readViews, keepView, removeView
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

/** Newest first. A damaged entry, or one of another project, is left out; the rest stay. */
export function readViews(workspace) {
  if (!workspace) return [];
  try {
    const list = JSON.parse(sessionStorage.getItem(keyOf(workspace)));
    return Array.isArray(list) ? list.filter((v) => usable(v, workspace)) : [];
  } catch {
    return [];
  }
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

/** -> {view} | {error}, the error in words for the person. */
export function keepView(workspace, typed, place) {
  const name = String(typed ?? '').trim().slice(0, NAME_MAX);
  if (!name) return { error: 'Enter a view name.' };
  if (!workspace || place?.workspace !== workspace) return { error: 'Not saved: the project is not known yet.' };
  const list = readViews(workspace);
  if (list.some((v) => v.name.toLowerCase() === name.toLowerCase())) return { error: 'A view with this name already exists. Enter another name.' };
  const view = { ...place, id: crypto.randomUUID(), name, savedAt: new Date().toISOString() };
  const error = write(workspace, [view, ...list]);
  return error ? { error } : { view };
}

export function removeView(workspace, id) {
  const error = write(workspace, readViews(workspace).filter((v) => v.id !== id));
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
