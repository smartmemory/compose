// The same panel sits beside the list on wide screens and replaces it on
// small ones. Follow a deliberate selection, never a background reread.
import { useLayoutEffect, useRef } from 'react';

export function useIdeaFocus(workspace, id, creating) {
  const room = useRef(null);
  const previous = useRef({});
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { workspace, id, creating };
    const root = room.current;
    if (!root || creating || document.querySelector('dialog[open]')) return;
    const active = document.activeElement;
    const board = root.querySelector('.ideas-board');
    if (id && (before.workspace !== workspace || before.id !== id)) {
      if (active === document.body || board?.contains(active)) {
        root.querySelector('[data-close-idea]')?.focus({ preventScroll: true });
      }
      return;
    }
    // A changed filter can remove the opener. Never jump to another card
    // (or take focus out of an editor) when that happens.
    if (workspace !== before.workspace || active !== document.body) return;
    if (before.creating) {
      board?.querySelector('[data-testid="new-idea-button"]')?.focus();
    } else if (!id && before.id && board) {
      const opener = [...board.querySelectorAll('[data-open-idea]')].find(el => el.dataset.openIdea === before.id);
      (opener ?? board.querySelector('input[aria-label="Search ideas"]'))?.focus();
    }
  }, [workspace, id, creating]);
  return room;
}

// Leave Escape to text editors, confirmation dialogs, menus and nested popups.
export function closeIdeaOnEscape(event, close) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
  if (event.target.closest('input,textarea,select,[contenteditable],[role="dialog"],[role="menu"],[aria-expanded="true"]') ||
      document.querySelector('dialog[open]')) return;
  event.preventDefault();
  close();
}
