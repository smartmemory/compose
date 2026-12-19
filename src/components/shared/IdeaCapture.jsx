import React, { useRef, useState } from 'react';

// A pending request belongs to one workspace in this browser tab. Reopening
// the form offers an explicit retry. Loading the page never submits a draft.
export function useIdeaCapture(workspace) {
  const slot = 'compose:idea:pending:' + workspace;
  const [pending, setPending] = useState(() => {
    try {
      const draft = JSON.parse(sessionStorage.getItem(slot));
      if (draft?.workspace === workspace && draft?.requestKey && typeof draft.title === 'string') return draft;
    } catch { /* In-memory retries still work when tab storage is disabled. */ }
    return null;
  });
  const [stored, setStored] = useState(!!pending);
  const [source, setSource] = useState(pending?.source ?? '');
  const [author, setAuthor] = useState(pending?.author ?? '');
  const [uncertainty, setUncertainty] = useState(pending?.uncertainty ?? '');
  const submitting = useRef(false);

  function forget(key) {
    try {
      if (JSON.parse(sessionStorage.getItem(slot))?.requestKey === key) sessionStorage.removeItem(slot);
    } catch { /* Storage unavailable. */ }
    setPending(null);
  }
  function reset() {
    setSource('');
    setAuthor('');
    setUncertainty('');
  }
  async function send(submit, fields) {
    if (submitting.current) return false;
    const args = pending ?? {
      ...fields, workspace, requestKey: Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''),
      source: source.trim() || fields.source, author: author.trim() || undefined,
      uncertainty: uncertainty.trim() || undefined,
    };
    submitting.current = true;
    setPending(args);
    try {
      sessionStorage.setItem(slot, JSON.stringify(args));
      setStored(true);
    } catch {
      setStored(false);
    }
    try {
      const result = await submit(args);
      if (!result?.id) throw Error('No receipt received.');
      forget(args.requestKey);
      reset();
      return true;
    } catch (error) {
      if (error.status === 400) forget(args.requestKey);
      throw error;
    } finally {
      submitting.current = false;
    }
  }
  return {
    pending, stored, source, author, uncertainty, setSource, setAuthor, setUncertainty,
    send, reset, discard: () => forget(pending?.requestKey),
  };
}

export function CaptureDetails({ capture, mobile }) {
  const style = mobile ? 'm-sheet-input' : 'w-full rounded border bg-background px-2 py-1 text-xs';
  const labelStyle = { display: 'grid', gap: 5, marginTop: 10, minWidth: 0 };
  return (
    <details className={mobile ? 'm-sheet-section' : 'text-xs'} open={!!capture.pending}>
      <summary style={{ cursor: 'pointer', paddingBlock: 6 }}>Source, author and open questions</summary>
      <label style={labelStyle}>Source<input className={style} value={capture.source}
        onChange={e => capture.setSource(e.target.value)} placeholder="Link or reference" /></label>
      <label style={labelStyle}>Author<input className={style} value={capture.author} maxLength={160}
        onChange={e => capture.setAuthor(e.target.value)} placeholder="Who suggested it?" /></label>
      <label style={labelStyle}>Open questions<textarea className={style} value={capture.uncertainty} rows={2} maxLength={2000}
        onChange={e => capture.setUncertainty(e.target.value)} placeholder="What still needs checking?" /></label>
    </details>
  );
}

export function CaptureRecovery({ capture, onDiscard }) {
  if (!capture.pending) return null;
  return (
    <div role="status" style={{ fontSize: 13, lineHeight: 1.5, paddingBlock: 6 }}>
      <strong>Save unconfirmed.</strong> Retry to find the original or save it once.
      {' '}{capture.stored ? 'Closing keeps this draft in this tab.' : 'Keep this form open. This tab cannot store the draft.'}
      <button type="button" style={{ textDecoration: 'underline', padding: 6 }} onClick={() => {
        capture.discard();
        onDiscard();
      }}>Discard local draft</button>
    </div>
  );
}
