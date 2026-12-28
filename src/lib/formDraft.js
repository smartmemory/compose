/**
 * formDraft.js: text a person typed and did not send yet. It stays in this window (sessionStorage), belongs to one
 * project and one form, and goes when it is sent or cleared by the person. Nothing is ever submitted from here.
 */

const blocked = new Map(); // drafts of a window whose storage is switched off

/** The place of one draft, or null while the project is unknown: then nothing is kept, so nothing can land in another. */
export function draftSlot(project, ...form) {
  return project ? 'compose:draft:' + JSON.stringify([project, ...form]) : null;
}

// The item and Alerts open the same decision. Always use the project that
// was showing when the form opened, including while a project switch loads.
export const gateCommentSlot = (project, gateId, mode) => draftSlot(project, 'gate comment', gateId, mode);

/** Snapshot before sending. An answer can arrive after a new form opens. */
export function pendingGateDrafts(project, gateId) {
  const drafts = ['revise', 'kill'].map(mode => {
    const key = gateCommentSlot(project, gateId, mode);
    return [key, readDraft(key)];
  });
  return () => { for (const [key, value] of drafts) dropDraft(key, value); };
}

export function readDraft(slot) {
  if (!slot) return null;
  if (blocked.has(slot)) return blocked.get(slot);
  try {
    return JSON.parse(sessionStorage.getItem(slot));
  } catch {
    return null;
  }
}

/** Keep `value`, a string or an object of fields. One without any text is the person's clearing. */
export function saveDraft(slot, value, text = value) {
  if (!slot) return;
  const words = typeof text === 'string' ? [text] : Object.values(text);
  if (!words.some((word) => typeof word === 'string' && word.trim())) { dropDraft(slot); return; }
  try {
    sessionStorage.setItem(slot, JSON.stringify(value));
    blocked.delete(slot);
  } catch {
    blocked.set(slot, value);
  }
}

/** Forget a draft. With `sent`, only when it is still what was sent: text typed since then stays. */
export function dropDraft(slot, sent) {
  if (!slot || (sent !== undefined && JSON.stringify(readDraft(slot)) !== JSON.stringify(sent))) return;
  blocked.delete(slot);
  try { sessionStorage.removeItem(slot); } catch { /* storage is off, the copy above is gone */ }
}

/**
 * After a send: the fields without those that are still what was sent. One typed again meanwhile stays, so an answer never
 * clears more than it answers.
 */
export function withoutSent(now, sent) {
  return Object.fromEntries(Object.entries(now ?? {}).filter(([name, value]) => !Object.hasOwn(sent, name) || value !== sent[name]));
}

// Filters live in the same store under `[project, 'filter', ...place]` with one string `value` (useKeptFilter.js). A saved view
// copies those and nothing else, so the text of a form never enters one.
const PREFIX = 'compose:draft:';
const restored = new Set();
let restores = 0;

/** Called when filters are put back; `restoreCount` tells a filter on screen to read its value again. */
export function onRestore(listener) { restored.add(listener); return () => restored.delete(listener); }
export const restoreCount = () => restores;

function filterSlots(project) {
  let names = [];
  try { names = Object.keys(sessionStorage); } catch { /* storage is off: only the copies above are left */ }
  return [...new Set([...names, ...blocked.keys()])].filter((name) => {
    if (!name.startsWith(PREFIX)) return false;
    try {
      const at = JSON.parse(name.slice(PREFIX.length));
      return Array.isArray(at) && at[0] === project && at[1] === 'filter';
    } catch { return false; }
  });
}

/** The filters of one project: [{place, value}]. */
export function keptFilters(project) {
  if (!project) return [];
  return filterSlots(project)
    .map((slot) => ({ place: JSON.parse(slot.slice(PREFIX.length)).slice(2), value: readDraft(slot)?.value }))
    .filter((f) => typeof f.value === 'string');
}

/** Put the filters of one project back to `list`; one that is not in it returns to its start. */
export function restoreFilters(project, list) {
  if (!project) return;
  for (const slot of filterSlots(project)) dropDraft(slot);
  for (const f of list) {
    if (Array.isArray(f?.place) && typeof f.value === 'string') saveDraft(draftSlot(project, 'filter', ...f.place), { value: f.value }, 'kept');
  }
  restores += 1;
  for (const listener of [...restored]) listener();
}
