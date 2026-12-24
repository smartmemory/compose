import React, { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { failureWords } from '../../lib/buildFailure.js';
import { checkRetry } from '../../lib/startBuild.js';
import { useStartReceipts } from '../../lib/startReceipts.js';
import { StartReceipts } from '../LaunchRecovery.jsx';
import { RetryPreview } from './RetryPreview.jsx';

// Keep a snapshot, including attempt identity, even when the active build
// changes underneath an open confirmation. Only the confirm button submits.
// A retry first asks what it runs again; the confirmed answer goes with the request.
// `onConfirm` may return `{ preview }`: the answer changed, nothing was started, ask again with that one.
// `held(args)`: an earlier start of the same thing has no known outcome yet, so a second one is not offered. `receipts` says why.
export function useBuildReview(onConfirm) {
  const [request, setRequest] = useState(null);
  const { rows, held } = useStartReceipts();
  const trigger = useRef(null);
  const pending = useRef(false);
  const [preview, setPreview] = useState(null);
  const [changed, setChanged] = useState(false);
  const [asked, setAsked] = useState(0);
  const retry = request?.retryOf;
  useEffect(() => {
    if (!retry || changed) return undefined;
    let current = true;
    setPreview(null);
    checkRetry(request).then(
      answer => { if (current) setPreview(answer); },
      error => { if (current) setPreview({ state: 'unavailable', why: error.message }); },
    );
    return () => { current = false; };
  }, [request, asked]); // eslint-disable-line react-hooks/exhaustive-deps -- `changed` is set together with `request`
  function review(args) {
    if (pending.current || held(args)) return;
    trigger.current = document.activeElement;
    setChanged(false);
    setPreview(null);
    setRequest(args);
  }
  async function confirm() {
    if (pending.current || !request || !ready || held(request)) return;
    pending.current = true;
    setRequest(null);
    try {
      const refused = await onConfirm(retry ? { ...request, retryOf: { ...retry, preview: preview.digest } } : request);
      if (refused?.preview) {
        setPreview(refused.preview);
        setChanged(true);
        setRequest({ ...request });
      }
    } finally { pending.current = false; }
  }
  const ready = !retry || preview?.state === 'ready';
  const action = retry ? (!ready ? 'Retry' : preview.goesOn ? 'Continue' : 'Restart') : request?.resume ? 'Resume' : 'Start';
  const mode = request?.mode === 'bug' ? 'Bug fix' : request?.mode === 'new' ? 'New feature' : 'Feature build';
  const dialog = request && (
    <Dialog.Root open onOpenChange={open => { if (!open) setRequest(null); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[300] bg-black/60" />
        <Dialog.Content
          onMouseDown={event => event.stopPropagation()}
          onEscapeKeyDown={event => event.stopPropagation()}
          className="fixed left-1/2 top-1/2 z-[301] flex max-h-[85vh] w-[min(26rem,92vw)] flex-col -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-card p-4 text-sm text-foreground shadow-xl [overflow-wrap:anywhere]"
          onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}
        >
          <Dialog.Title className="text-base font-semibold">{action} {request.featureCode || 'a new feature'}?</Dialog.Title>
          <Dialog.Description className="my-2 text-muted-foreground">
            {mode} · {retry
              ? 'The earlier attempt stays in history.'
              : request.resume ? 'Continue only the selected run.'
              : request.mode === 'new' ? 'Create work from this request.'
              : 'The driver may continue unfinished work for this code.'}
          </Dialog.Description>
          {retry && (
            <div className="min-h-0 space-y-3 overflow-auto" tabIndex={0} role="group" aria-label="What the retry does">
              <p>Previous attempt · ended {new Date(retry.completedAt).toLocaleString()}</p>
              {changed && <p role="alert" className="text-destructive">What the retry does has changed since you looked. Nothing was started.</p>}
              {!preview && <p role="status" className="text-muted-foreground">Working out what the retry runs again…</p>}
              {preview?.state === 'ready' && <RetryPreview preview={preview} />}
              {preview && preview.state !== 'ready' && <p role="status">{preview.why}</p>}
            </div>
          )}
          {request.description && <p className="max-h-[30vh] overflow-auto whitespace-pre-wrap">{request.description}</p>}
          <div className="mt-4 flex shrink-0 justify-end gap-2">
            <Dialog.Close type="button" className="rounded border border-border px-3 py-2">Cancel</Dialog.Close>
            {retry && preview?.state === 'unavailable' && (
              <button type="button" className="rounded border border-border px-3 py-2" onClick={() => { setChanged(false); setPreview(null); setAsked(n => n + 1); }}>Try again</button>
            )}
            <button type="button" className="rounded bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50" disabled={!ready || held(request)} onClick={confirm}>Confirm {action.toLowerCase()}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
  return { review, dialog, held, receipts: rows.length > 0 && <StartReceipts rows={rows} /> };
}

export function buildOutcome(result, code, fallback) {
  const failed = result?.ok === false || ['failed', 'killed', 'aborted'].includes(result?.status);
  const message = result?.status || failed
    ? [code, result.status || 'failed', failureWords(result.failureReason)?.text].filter(Boolean).join(' · ')
    : result?.started ? fallback : 'Request received for ' + code + '. Check build history for the outcome.';
  return { message, failed };
}
