import React, { useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';

// Keep a snapshot, including attempt identity, even when the active build
// changes underneath an open confirmation. Only the confirm button submits.
export function useBuildReview(onConfirm) {
  const [request, setRequest] = useState(null);
  const trigger = useRef(null);
  const pending = useRef(false);
  function review(args) {
    if (pending.current) return;
    trigger.current = document.activeElement;
    setRequest(args);
  }
  async function confirm() {
    if (pending.current || !request) return;
    pending.current = true;
    setRequest(null);
    try { await onConfirm(request); } finally { pending.current = false; }
  }
  const action = request?.retryOf ? 'Restart' : request?.resume ? 'Resume' : 'Start';
  const mode = request?.mode === 'bug' ? 'Bug fix' : request?.mode === 'new' ? 'New feature' : 'Feature build';
  const dialog = request && (
    <Dialog.Root open onOpenChange={open => { if (!open) setRequest(null); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[300] bg-black/60" />
        <Dialog.Content
          onMouseDown={event => event.stopPropagation()}
          onEscapeKeyDown={event => event.stopPropagation()}
          className="fixed left-1/2 top-1/2 z-[301] w-[min(26rem,92vw)] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-card p-4 text-sm text-foreground shadow-xl [overflow-wrap:anywhere]"
          onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}
        >
          <Dialog.Title className="text-base font-semibold">{action} {request.featureCode || 'a new feature'}?</Dialog.Title>
          <Dialog.Description className="my-2 text-muted-foreground">
            {mode} · {request.retryOf
              ? 'Start a new attempt using current inputs. The prior run stays in history.'
              : request.resume ? 'Continue only the selected run.'
              : request.mode === 'new' ? 'Create work from this request.'
              : 'The driver may continue unfinished work for this code.'}
          </Dialog.Description>
          {request.retryOf && <p>Previous attempt · {request.retryOf.flowId || 'No run ID'} · {request.retryOf.completedAt}</p>}
          {request.expectedFlowId && <p>Run {request.expectedFlowId}</p>}
          {request.description && <p className="max-h-[30vh] overflow-auto whitespace-pre-wrap">{request.description}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <Dialog.Close type="button" className="rounded border border-border px-3 py-2">Cancel</Dialog.Close>
            <button type="button" className="rounded bg-primary px-3 py-2 text-primary-foreground" onClick={confirm}>Confirm {action.toLowerCase()}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
  return { review, dialog };
}

export function buildOutcome(result, code, fallback) {
  const run = result?.flowId ? ' · ' + result.flowId : '';
  const failed = result?.ok === false || ['failed', 'killed', 'aborted'].includes(result?.status);
  const message = result?.status || failed
    ? [code, result.status || 'failed', result.failureReason].filter(Boolean).join(' · ')
    : result?.started ? fallback : 'Request received for ' + code + '. Check build history for the outcome.';
  return { message: message + run, failed };
}
