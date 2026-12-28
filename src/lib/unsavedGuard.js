/**
 * unsavedGuard.js: the browser asks before a reload or a close of the page drops an edit that is not saved (A05-N4).
 *
 * Whoever keeps edits in memory registers one question, `isUnsaved()`. The browser words the dialog itself, and "Leave" always works.
 */
const questions = new Set();

function onBeforeUnload(event) {
  for (const isUnsaved of questions) {
    let unsaved = false;
    try { unsaved = isUnsaved(); } catch (error) { console.warn('WARNING unsavedGuard: could not tell whether an edit is unsaved', error); }
    if (!unsaved) continue;
    event.preventDefault();
    event.returnValue = 'unsaved'; // older browsers ask only when this is set
    return;
  }
}

/** Registers a question; returns the function that takes it back. */
export function guardUnsaved(isUnsaved) {
  if (!questions.size) window.addEventListener('beforeunload', onBeforeUnload);
  questions.add(isUnsaved);
  return () => {
    questions.delete(isUnsaved);
    if (!questions.size) window.removeEventListener('beforeunload', onBeforeUnload);
  };
}
