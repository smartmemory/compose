import React, { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { failureWords } from '../../lib/buildFailure.js';
import { buildDisposition } from '../../lib/buildDisposition.js';
import { checkFeature, checkRetry } from '../../lib/startBuild.js';
import { useStartReceipts } from '../../lib/startReceipts.js';
import { StartReceipts } from '../LaunchRecovery.jsx';
import { RetryPreview } from './RetryPreview.jsx';
import { StartCopy, useWorkStart } from './StartCopy.jsx';

// Keep a snapshot, including attempt identity, even when the active build
// changes underneath an open confirmation. Only the confirm button submits.
// A retry first asks what it runs again; the confirmed answer goes with the request.
// A new start of a feature or a bug fix shows its title and its plan, or why it may not start now. The start itself asks again.
// Every question also says what happens to the project: own copy, where the result goes, what stays behind. A project that cannot be
// copied stops the start here. A new feature from a description only writes its documents and has no copy.
// `onConfirm` may return `{ preview }`: the answer changed, nothing was started, ask again with that one.
// `review(args, ran)`: `ran` is the past build that runs again. The question then names its workflow and its task.
// `called`: what the question calls work that has no code of its own.
// `held(args)`: an earlier start of the same thing has no known outcome yet, so a second one is not offered. `receipts` says why.
export function useBuildReview(onConfirm, { prerequisite, receiptCode } = {}) {
  const [request, setRequest] = useState(null);
  const [ran, setRan] = useState(null);
  const [name, setName] = useState(null);
  const { rows, held } = useStartReceipts();
  const trigger = useRef(null);
  const pending = useRef(false);
  const [preview, setPreview] = useState(null);
  const [changed, setChanged] = useState(false);
  const [asked, setAsked] = useState(0);
  const retry = request?.retryOf;
  const [about, setAbout] = useState(null);
  const fresh = Boolean(request?.featureCode) && ['feature', 'bug'].includes(request.mode) && !retry && !request.again && !request.resume && !request.expectedFlowId;
  useEffect(() => {
    setAbout(null);
    if (!fresh) return undefined;
    let current = true;
    checkFeature(request).then(
      answer => {
        if (current) setAbout(['held', 'ready'].includes(answer?.state) ? answer : { state: 'unknown' });
      },
      error => {
        console.warn('[build] what would be built could not be read:', error.message);
        if (current) setAbout({ state: 'unknown' });
      },
    );
    return () => { current = false; };
  }, [request, fresh, asked]);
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
  const copies = Boolean(request) && request.mode !== 'new';
  const copy = useWorkStart(copies ? request : null);
  function review(args, past = null, called = null) {
    if (pending.current || held(args)) return;
    trigger.current = document.activeElement;
    setChanged(false);
    setAbout(null);
    setPreview(null);
    setRan(past);
    setName(called);
    setRequest(args);
  }
  async function confirm() {
    if (pending.current || !request || !ready || held(request)) return;
    pending.current = true;
    setRequest(null);
    try {
      const reviewed = retry ? { ...request, retryOf: { ...retry, preview: preview.digest } }
        : fresh && about.sourceRevision !== undefined ? { ...request, sourceRevision: about.sourceRevision } : request;
      const refused = await onConfirm(reviewed);
      if (refused?.preview) {
        setPreview(refused.preview);
        setChanged(true);
        setRequest({ ...request });
      }
    } finally { pending.current = false; }
  }
  const ready = (retry ? preview?.state === 'ready' : !fresh || about?.state === 'ready') && !(copies && copy?.state === 'held');
  const action = retry ? (preview?.state !== 'ready' ? 'Retry' : preview.goesOn ? 'Continue' : 'Restart') : request?.resume ? 'Resume' : 'Start';
  const kind = request?.mode === 'bug' ? 'Bug fix' : request?.mode === 'new' ? 'New feature' : 'Feature build';
  const mode = ran?.workflow ? `Workflow ${ran.workflow}` : kind;
  const waiting = fresh && about?.state === 'held' && prerequisite && Array.isArray(about.waitsFor)
    ? about.waitsFor.map(prerequisite).filter(Boolean) : [];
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
          <Dialog.Title className="text-base font-semibold">{action} {name || request.featureCode || 'a new feature'}?</Dialog.Title>
          <Dialog.Description className="my-2 text-muted-foreground">
            {mode} · {retry
              ? 'The earlier attempt stays in history.'
              : request.again ? 'It runs once more from the beginning, as the workflow is saved now. If a run of this work is still open, that run is ended first.'
              : request.resume ? 'Continue only the selected run.'
              : request.mode === 'new' ? 'Create work from this request. The documents are written directly into the project.'
              : 'The driver may continue unfinished work for this code.'}
          </Dialog.Description>
          <div className="min-h-0 overflow-auto" tabIndex={0} role="group" aria-label="What this start does" data-testid="build-review-body">
          {retry && (
            <div className="mb-3 space-y-3" role="group" aria-label="What the retry does">
              <p>Previous attempt · ended {new Date(retry.completedAt).toLocaleString()}</p>
              {changed && <p role="alert" className="text-destructive">What the retry does has changed since you looked. Nothing was started.</p>}
              {!preview && <p role="status" className="text-muted-foreground">Working out what the retry runs again…</p>}
              {preview?.state === 'ready' && <RetryPreview preview={preview} />}
              {preview && preview.state !== 'ready' && <p role="status">{preview.why}</p>}
            </div>
          )}
          {fresh && !about && <p role="status" className="mb-3 text-muted-foreground">Checking the plan and prerequisites…</p>}
          {fresh && about?.state === 'ready' && (
            <div className="mb-3">
              {about.title && about.title !== name && <p className="font-medium">{about.title}</p>}
              {!!about.prerequisites?.length && <p>Depends on {about.prerequisites.join(', ')}</p>}
              {about.planWarning && <p role="status">{about.planWarning}</p>}
              {(about.plan || !about.planWarning) && <p className="text-muted-foreground">{about.plan ? `Plan: ${about.plan}` : 'No plan is written yet. The build writes one first.'}</p>}
              {about.planExcerpt && <blockquote className="mt-1 border-l-2 border-border pl-2">{about.planExcerpt}</blockquote>}
            </div>
          )}
          {fresh && about?.state === 'held' && (
            <div className="mb-3 rounded-md border border-border p-3">
              <p role="alert" className="font-medium">{about.hold || about.why}</p>
              {waiting.map(({ id, title, open }) => (
                <button key={id} type="button" className="mt-2 block text-left text-sm underline underline-offset-2"
                  onClick={() => { setRequest(null); open(); }}>
                  Open {id} · {title}
                </button>
              ))}
            </div>
          )}
          {fresh && about?.state === 'unknown' && <p role="status" className="mb-3 text-muted-foreground">The plan and prerequisites could not be checked. Try again before starting.</p>}
          {ran && (
            <div className="mb-3">
              <p className="text-xs font-medium text-muted-foreground">Task it is given</p>
              <p className="max-h-[20vh] overflow-auto whitespace-pre-wrap">{ran.task || 'The one written in the folder of the work item.'}</p>
            </div>
          )}
          {request.description && <p className="max-h-[30vh] overflow-auto whitespace-pre-wrap">{request.description}</p>}
          {copies && (
            <div className="mt-3 border-t border-border pt-3">
              {!fresh && <p className="mb-1 text-xs font-medium text-muted-foreground">What happens to the project</p>}
              <StartCopy compact={fresh} start={copy} code={request.featureCode} goesOn={Boolean(request.resume || (retry && preview?.goesOn))} />
            </div>
          )}
          </div>
          <div className="mt-4 flex shrink-0 justify-end gap-2">
            <Dialog.Close type="button" className="rounded border border-border px-3 py-2">Cancel</Dialog.Close>
            {((retry && preview?.state === 'unavailable') || (fresh && about?.state === 'unknown')) && (
              <button type="button" className="rounded border border-border px-3 py-2" onClick={() => { setChanged(false); setPreview(null); setAsked(n => n + 1); }}>Try again</button>
            )}
            <button type="button" className="rounded bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50" disabled={!ready || held(request)} onClick={confirm}>Confirm {action.toLowerCase()}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
  const visible = receiptCode ? rows.filter(row => row.code === receiptCode) : rows;
  return { review, dialog, held, receipts: visible.length > 0 && <StartReceipts rows={visible} /> };
}

export function buildOutcome(result, code, fallback) {
  if (buildDisposition(result) === 'review') return { message: code + ' needs review. See Past builds for details.', failed: false };
  if (result?.status === 'aborted') return { message: code + ' was stopped.', failed: false };
  const failed = result?.ok === false || ['failed', 'killed'].includes(result?.status);
  const message = result?.status || failed
    ? [code, result.status || 'failed', failureWords(result.failureReason)?.text].filter(Boolean).join(' · ')
    : result?.started ? fallback : 'Request received for ' + code + '. Check build history for the outcome.';
  return { message, failed };
}
