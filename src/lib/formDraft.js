/**
 * formDraft.js: text a person typed and did not send yet. It stays in this window (sessionStorage), belongs to one
 * project and one form, and goes when it is sent or cleared by the person. Nothing is ever submitted from here.
 */

const blocked = new Map(); // drafts of a window whose storage is switched off

/** The place of one draft, or null while the project is unknown: then nothing is kept, so nothing can land in another. */
export function draftSlot(project, ...form) {
  return project ? 'compose:draft:' + JSON.stringify([project, ...form]) : null;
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
