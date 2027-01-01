// A historical read of one original start. Opening the dialog is the only trigger.
// The reservation identifies the executor at admission, never its present state.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { validMark } from '../../lib/launch-mark.js';
import { readLaunchOrigin } from '../lib/reviewedStart.js';

function Record({ origin }) {
  const { run, step, planVersion, workflowRevision, admittedAt, executorRef, attemptRef } = origin;
  const when = new Date(admittedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'long' });
  const fields = [
    ['Approved plan', 'Version ' + planVersion],
    ['Approved workflow', workflowRevision],
    ['Recorded run', run],
    ['Step', step],
    ['Capacity checked', <time dateTime={admittedAt}>{when}</time>],
    ['Executor reference', executorRef.slice(0, 12)],
    ['Attempt reference', attemptRef.slice(0, 12)],
  ];
  return <>
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
      {fields.map(([label, value]) => <React.Fragment key={label}>
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="font-medium whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</dd>
      </React.Fragment>)}
    </dl>
    <p className="text-xs text-muted-foreground mt-4">The executor was reserved at the time shown. This record does not confirm current progress or completion.</p>
  </>;
}

// The receipt behind an open dialog can come from a reading that has since failed.
export const EARLIER = 'Compose could not refresh the starts. This is from an earlier reading and may be out of date.';

function Inspector({ workspace, receipt, stale, onOpenChange }) {
  const dialog = useRef(null);
  const trigger = useRef(null);
  const closeButton = useRef(null);
  const active = useRef(null);
  const [state, setState] = useState(null);
  const read = () => {
    const request = {};
    active.current = request;
    // Read again leaves with this state. Focus must stay inside, or Escape passes the dialog by.
    closeButton.current?.focus();
    setState({ loading: true });
    readLaunchOrigin(workspace, receipt).then(
      origin => { if (active.current === request) setState({ origin }); },
      () => { if (active.current === request) setState({ error: true }); }
    );
  };
  const open = state !== null;
  useLayoutEffect(() => {
    if (!open) return;
    const el = dialog.current;
    el.showModal();
    onOpenChange?.(true);
    return () => { el.close(); onOpenChange?.(false); };
  }, [open]);
  // Read again is withdrawn from an earlier reading. Keep the focus it may have held inside.
  useLayoutEffect(() => {
    if (stale && open && !dialog.current.contains(document.activeElement)) closeButton.current.focus();
  }, [stale, open]);
  const close = () => {
    active.current = null;
    dialog.current?.close();
    setState(null);
    trigger.current?.focus();
  };
  // Keep the launch menu and its parent view open when dismissing this dialog.
  const onKey = (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    event.preventDefault();
    close();
  };
  return <>
    <button ref={trigger} type="button" className="min-h-8 px-2 underline underline-offset-2 text-xs" aria-haspopup="dialog"
      onClick={read}>View start details</button>
    {open && <div className="ov-plain contents"><dialog ref={dialog} role="dialog" aria-label="Original start" onKeyDown={onKey} onCancel={close}
      className="fixed inset-0 !m-auto w-[min(29rem,94vw)] max-h-[90dvh] overflow-y-auto rounded-lg bg-background text-foreground border border-border backdrop:bg-black/50">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2">
        <strong>Original start</strong>
        <button ref={closeButton} type="button" className="min-h-9 px-2 text-sm underline" onClick={close}>Close</button>
      </div>
      <div className="p-4">
        <p className="font-semibold text-sm [overflow-wrap:anywhere]">{receipt.feature} · {receipt.unit}</p>
        <p className="mb-4 mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">Request {receipt.request}</p>
        {stale && <p role="status" className="mb-3 text-sm font-semibold">{EARLIER}</p>}
        {state.loading && <p role="status">Reading the original start…</p>}
        {state.origin && <Record origin={state.origin} />}
        {state.error && <>
          <p role="alert">Details for this exact start are unavailable. The original receipt is unchanged.</p>
          {!stale && <button type="button" className="mt-2 min-h-9 underline" onClick={read}>Read again</button>}
        </>}
      </div>
    </dialog></div>}
  </>;
}

export default function StartDetails({ workspace, receipt, stale, onOpenChange }) {
  const { request, feature, unit, job, mark } = receipt;
  if (!workspace || !request || !feature || !unit || !job || !validMark(job, mark) ||
      receipt.state !== 'accepted' || receipt.reviewedStart !== true || receipt.executionVerified !== true ||
      (receipt.workspace && receipt.workspace !== workspace)) return null;
  return <Inspector key={JSON.stringify([workspace, request, feature, unit, mark])} workspace={workspace} receipt={receipt}
    stale={stale} onOpenChange={onOpenChange} />;
}
