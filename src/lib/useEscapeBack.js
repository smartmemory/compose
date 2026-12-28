import { useEffect, useRef } from 'react';

const DIALOG = '[role="dialog"], [role="alertdialog"], dialog[open]';

/**
 * While `active`, Escape answers the question that is open on the page (`back`) and does not leave the page as well.
 * It listens on the document: the page's own Escape listens on the window, later, and leaves a key alone that is taken.
 * An open dialog keeps its own Escape.
 */
export function useEscapeBack(active, back) {
  const now = useRef(back);
  now.current = back;
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector(DIALOG)) return;
      e.preventDefault();
      now.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active]);
}
