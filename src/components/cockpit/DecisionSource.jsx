/**
 * DecisionSource.jsx — where a decision was written down, read on this computer (COMP-V2-ACCEPTANCE-FIXES-1, A14-F6).
 *
 * With the Wiki on, a decision's source opens there. With the Wiki off it opens here: the ledger line or the owner's answer
 * itself, from Compose's own server. `read` answers the text or throws the sentence to show.
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { whyWords } from '../../lib/sourceWords.js';

export default function DecisionSource({ title, read, onClose }) {
  const dialog = useRef(null);
  const [got, setGot] = useState(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    const source = document.activeElement;
    el.showModal();
    return () => { el.close(); source?.focus?.(); };
  }, []);
  useEffect(() => {
    let live = true;
    read().then((text) => live && setGot({ text }), (e) => live && setGot({ error: e?.message || 'This could not be read.' }));
    return () => { live = false; };
  }, [read]);
  return (
    <dialog ref={dialog} onCancel={onClose} aria-label={title} data-testid="decision-source-reader"
      className="m-auto w-[min(48rem,94vw)] max-h-[88dvh] rounded-lg bg-background text-foreground border border-border backdrop:bg-black/50">
      <div className="sticky top-0 bg-background p-3 flex items-center justify-between gap-3 border-b border-border">
        <strong className="text-sm">{title}</strong>
        <button type="button" className="p-2 text-sky-500" onClick={onClose}>Close</button>
      </div>
      <div className="p-4 text-sm">
        {!got ? <p role="status">Reading…</p>
          : got.error ? <p role="alert">{whyWords(got.error) || 'This could not be read.'}</p>
            : <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{got.text}</p>}
      </div>
    </dialog>
  );
}
