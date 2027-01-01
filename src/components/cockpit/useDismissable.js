import { useEffect } from 'react';

/**
 * Close a popover on outside mousedown or Escape (the EnvironmentHealthPanel pattern). With `returnFocus`, Escape pressed
 * inside it first puts focus on its button (the first one in the root), so focus does not fall to the page with the popover.
 */
export default function useDismissable(open, rootRef, onClose, { returnFocus = false } = {}) {
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!rootRef.current?.contains(e.target)) onClose(); };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (returnFocus && rootRef.current?.contains(document.activeElement)) rootRef.current.querySelector('button')?.focus();
      onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, rootRef, onClose, returnFocus]);
}
