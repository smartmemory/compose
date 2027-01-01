/**
 * resolveDrafts.js: what is typed in a warning's "Resolved…" form or a question's reply box, kept in memory while the page
 * is open.
 *
 * A project switch empties the warnings and closes the inbox drawer, so a form's own state does not survive it. A draft
 * belongs to one project, one form (`scope`: the banner or the inbox drawer) and one warning or question. Nothing is stored on disk.
 * Without a `scope` the draft lives and dies with the component that shows it.
 */
import { useState, useSyncExternalStore } from 'react';
import { getPageProject } from '../../../lib/pageProject.js';

const EMPTY = Object.freeze({ open: false, text: '' });
const drafts = new Map(); // JSON [project, scope, warning key] -> {open, text}
const subscribers = new Set();
const subscribe = (fn) => { subscribers.add(fn); return () => subscribers.delete(fn); };

function put(key, draft) {
  if (draft) drafts.set(key, draft);
  else drafts.delete(key);
  for (const fn of subscribers) fn();
}

/** Is anything typed in this project's forms of one surface, on screen or folded away? */
export function hasDrafts(scope) {
  const project = getPageProject();
  return [...drafts].some(([key, { text }]) => {
    const [p, s] = JSON.parse(key);
    return p === project && s === scope && Boolean(text.trim());
  });
}

/** The person closed a form's surface: forget what this project had typed there. */
export function forgetDrafts(scope) {
  const project = getPageProject();
  for (const key of [...drafts.keys()]) {
    const [p, s] = JSON.parse(key);
    if (p === project && s === scope) put(key, null);
  }
}

/**
 * `{open, text, edit, cancel, sent}` for one warning's form. `cancel` forgets the draft. `sent(words)` is for an accepted
 * answer: it forgets the draft only while it still holds those words, so a late reply never removes anything newer. All
 * three act on the project and warning they were made for, even when called after the page has moved on.
 */
export function useResolveDraft(scope, warningKey) {
  const key = scope && warningKey ? JSON.stringify([getPageProject(), scope, warningKey]) : null;
  const [local, setLocal] = useState(EMPTY);
  const held = useSyncExternalStore(subscribe, () => drafts.get(key) ?? EMPTY);
  const { open, text } = key ? held : local;
  const edit = (patch) => (key ? put(key, { ...(drafts.get(key) ?? EMPTY), ...patch }) : setLocal((d) => ({ ...d, ...patch })));
  const cancel = () => (key ? put(key, null) : setLocal(EMPTY));
  const sent = (words) => { if (key && drafts.get(key)?.text.trim() === words) put(key, null); };
  return { open, text, edit, cancel, sent };
}
