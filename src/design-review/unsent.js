// Unsent text in a form stops what opens another form or goes elsewhere on this page: nothing a person typed goes away without their word.
import { useCallback, useEffect, useRef, useState } from 'react';

const TICKS = ['checkbox', 'radio', 'button', 'submit'];
/** What the panel rule calls unsent (usePanelDismiss): text or a file in a field. All fields of these forms start empty. */
const isTyped = (root) => [...root?.querySelectorAll('textarea, input') ?? []].some((field) => !TICKS.includes(field.type) && field.value.trim());

/** The open forms of a library. `free()` says whether another form may open. If not, each form that stops it says why. */
export function useOpenForms() {
  const open = useRef(new Set());
  const free = useCallback(() => {
    const unsent = [...open.current].filter((form) => form.isUnsent());
    for (const form of unsent) form.tell();
    return unsent.length === 0;
  }, []);
  return useRef({ open: open.current, free }).current;
}

/** Adds the form inside `root` while `form` is there. `held` is the one the panel rule asks. Answers { told, changed }: whether to say it. */
export function useOpenForm({ open }, form, root, held) {
  const [told, setTold] = useState(false);
  useEffect(() => {
    setTold(false);
    if (!form) return undefined;
    const one = { isUnsent: () => !!held?.current || isTyped(root.current), tell() { setTold(true); root.current?.scrollIntoView({ block: 'nearest' }); } };
    open.add(one);
    return () => { open.delete(one); };
  }, [open, form, root, held]);
  return { told, changed: useCallback(() => setTold(false), []) };
}
