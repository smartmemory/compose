import { useEffect, useLayoutEffect, useRef } from 'react';

// What is open right now, oldest first. A click is for what lies on top; panels that stand side by side close together.
const layers = [];

/** Keep `rootRef` in the order of open things while `open`; the returned ref holds its entry. */
function useLayer(open, rootRef, popover = false) {
  const entry = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const layer = { rootRef, popover };
    entry.current = layer;
    layers.push(layer);
    return () => { layers.splice(layers.indexOf(layer), 1); entry.current = null; };
  }, [open, rootRef, popover]);
  return entry;
}

/** Does something opened after this layer lie over it: a popover, a modal drawer, a panel on the same spot? */
function isBelow(layer) {
  const box = layer.rootRef.current.getBoundingClientRect();
  return layers.slice(layers.indexOf(layer) + 1).some(({ rootRef, popover }) => {
    const top = rootRef.current;
    if (popover || top?.tagName === 'DIALOG') return true;
    const other = top?.getBoundingClientRect();
    return Boolean(other) && other.left < box.right && other.right > box.left && other.top < box.bottom && other.bottom > box.top;
  });
}

/**
 * Close a popover on outside mousedown or Escape (the EnvironmentHealthPanel pattern). With `returnFocus`, Escape pressed
 * inside it first puts focus on its button (the first one in the root), so focus does not fall to the page with the popover.
 */
export default function useDismissable(open, rootRef, onClose, { returnFocus = false } = {}) {
  useLayer(open, rootRef, true);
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

// ---- Side panels ----------------------------------------------------------------------------------------------------------
const PANEL = 'data-right-panel';
const DIALOG = 'dialog[open], [role="dialog"]:not([hidden]), [role="alertdialog"], [aria-modal="true"]';
const FLOATING = `${DIALOG}, [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], [${PANEL}]`;
const MOVED = 5; // px between press and release: more is marking text, resizing or moving a graph, not a click

/** Is this press outside `root`? The backdrop of a native dialog is the dialog itself, pressed outside its own box. */
function isOutside(root, event) {
  if (root.contains(event.target)) {
    if (event.target !== root || root.tagName !== 'DIALOG') return false;
    const box = root.getBoundingClientRect();
    return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
  }
  const other = event.target.closest?.(FLOATING);
  return !other || other.contains(root);
}

/** A dialog or a popover that is open over the panel, or inside it: the click is for that one. */
function isCovered(root) {
  return [...document.querySelectorAll(DIALOG)].some((el) => el !== root && !el.contains(root) && !el.hasAttribute(PANEL)
    && (el.checkVisibility?.() ?? true));
}

const isText = (el) => el.isContentEditable || el.tagName === 'TEXTAREA'
  || (el.tagName === 'INPUT' && !['search', 'checkbox', 'radio', 'range', 'button', 'submit'].includes(el.type));
const isFilter = (el) => /^(search|find|filter)\b/i.test(el.getAttribute('aria-label') || el.getAttribute('placeholder') || '');
const textOf = (el) => (el.isContentEditable ? el.textContent : el.value) ?? '';

/**
 * Follow what is typed into the panel's text fields. A field that stays on screen after saving names its saved value in
 * `data-saved`. `some()` says whether any of it is still there, not sent or saved.
 */
function followDrafts(rootRef) {
  const before = new Map();
  const typed = new Set();
  const ours = (el) => rootRef.current?.contains(el) && isText(el) && !isFilter(el);
  const onFocus = ({ target }) => { if (ours(target) && !before.has(target)) before.set(target, textOf(target)); };
  const onInput = ({ target }) => { if (ours(target)) typed.add(target); };
  if (document.activeElement) onFocus({ target: document.activeElement });
  document.addEventListener('focusin', onFocus, true);
  document.addEventListener('input', onInput, true);
  return {
    some: () => [...typed].some((el) => el.isConnected && textOf(el).trim() && textOf(el) !== (el.dataset.saved ?? before.get(el))),
    stop: () => {
      document.removeEventListener('focusin', onFocus, true);
      document.removeEventListener('input', onInput, true);
    },
  };
}

/**
 * Close a side panel on a click or tap outside it. Escape stays with the panel. Returns the ref for the panel's root.
 * - It acts after the click, so the page's own answer comes first: a click on another row changes `subject` and the panel
 *   stays, now with that record.
 * - A press that starts in the panel, or moves, is not a click outside.
 * - A dialog, a menu or another side panel keeps its own clicks.
 * - Typed text that is not sent keeps the panel open. `hold()` adds drafts the panel keeps elsewhere.
 */
export function usePanelDismiss(open, onClose, { ref, subject, hold } = {}) {
  const own = useRef(null);
  const rootRef = ref ?? own;
  const layer = useLayer(open, rootRef);
  const now = useRef(null);
  useLayoutEffect(() => { now.current = { onClose, subject, hold }; });
  useEffect(() => {
    const root = rootRef.current;
    if (!open || !root) return undefined;
    root.setAttribute(PANEL, '');
    const drafts = followDrafts(rootRef);
    let press = null;
    let timer = null;
    const onDown = (e) => {
      const on = e.button === 0 && !isBelow(layer.current) && isOutside(root, e) && !isCovered(root);
      press = on ? { x: e.clientX, y: e.clientY, subject: now.current.subject } : null;
    };
    const onClick = (e) => {
      const from = press;
      press = null;
      // The second click of a double click is not a wish to close what the first one opened.
      if (!from || e.detail > 1 || Math.hypot(e.clientX - from.x, e.clientY - from.y) > MOVED) return;
      timer = setTimeout(() => {
        const at = now.current;
        if (at.subject === from.subject && !drafts.some() && !at.hold?.()) at.onClose();
      }, 0);
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('click', onClick, true);
    return () => {
      clearTimeout(timer);
      drafts.stop();
      root.removeAttribute(PANEL);
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('click', onClick, true);
    };
  }, [open, rootRef, layer]);
  return rootRef;
}
