import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { countWords, discardWork, fetchWorkContents, integrateWork, shortCommit, slotWords, stopSlotWait } from '../../lib/buildWork.js';
import { refreshBuildWork } from '../../lib/useBuildWork.js';
import PairLink from '../shared/PairLink.jsx';

function ChangedFiles({ title, summary }) {
  return <>
    <p className="font-medium">{title} · {countWords(summary.count, 'file')}</p>
    <ul className="font-mono text-xs">{summary.files.map(name => <li key={name}>{name}</li>)}</ul>
    {summary.count > summary.files.length && <p>and {summary.count - summary.files.length} more</p>}
  </>;
}

function mergeWords(work, approve) {
  if (approve) return 'Approve ' + shortCommit(approve) + ' and merge' + (work.hold?.withoutTests ? ' without tests' : '');
  return 'Merge reviewed copy';
}

/** The dialog covers the row it came from, so what the row offers during a merge is offered here. `live` is that row as it is now. */
function SlotWait({ live }) {
  const [refused, setRefused] = useState(null);
  const words = live && slotWords(live);
  async function stop() {
    setRefused(null);
    try { await stopSlotWait(live); } catch (error) { setRefused(error.message); } finally { await refreshBuildWork(); }
  }
  if (!words && !refused) return null;
  return (
    <div className="mt-3 space-y-2">
      {words && <p role="status">{words}</p>}
      {live?.testSlot?.stop && <button type="button" onClick={stop} className="min-h-11 rounded border border-border px-3 py-2">Stop waiting</button>}
      {refused && <p role="alert" className="text-destructive">{refused}</p>}
    </div>
  );
}

/**
 * Keep the inspected checkout and receipt together, even while the list behind this dialog refreshes.
 * `approve` is the commit the person chose to approve. A hold alone approves nothing.
 */
export default function SavedWorkReview({ work, live, merge, approve = null, onClose, onDone }) {
  const [holds, setHolds] = useState(null);
  const [unread, setUnread] = useState(null);
  const [asked, setAsked] = useState(0);
  const [refused, setRefused] = useState(null);
  const [sending, setSending] = useState(false);
  const sent = useRef(false); // state comes a moment later than a second press
  const cancel = useRef(null);
  const { folder, inspectBeforeAction } = work;
  const action = merge ? mergeWords(work, approve) : 'Discard the work';

  useEffect(() => {
    if (!folder) return undefined;
    let current = true;
    setHolds(null);
    setUnread(null);
    fetchWorkContents(work.id).then(
      (said) => {
        if (!current) return;
        if (said.id !== work.id || (inspectBeforeAction && !said.copyRevision))
          setUnread('The copy could not be verified. Reload Past builds.');
        else if (merge && (!said.destination || !said.projectChanges)) setUnread('Check out the destination branch in the project, then try again.');
        else setHolds(said);
      },
      (error) => { if (current) setUnread(error.message); },
    );
    return () => { current = false; };
  }, [work.id, folder, asked, inspectBeforeAction, merge]);

  const known = !folder || Boolean(holds);
  const confirm = useCallback(async () => {
    if (sent.current || !known) return;
    sent.current = true;
    setSending(true);
    setRefused(null);
    try {
      const revision = !folder && inspectBeforeAction ? 'absent' : holds?.copyRevision;
      const inspection = revision ? { copyRevision: revision } : undefined;
      const answer = merge
        ? await integrateWork(work, approve, { ...inspection, destination: holds.destination })
        : await discardWork(work, inspection);
      onDone({ ok: true, answer });
    } catch (error) {
      // Compose may have changed the copy meanwhile: what the question says is then no longer true, so it is asked anew.
      setRefused(error);
      onDone({ ok: false, error });
    } finally { setSending(false); }
  }, [known, work, folder, inspectBeforeAction, holds, merge, approve, onDone]);

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !sending) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[300] bg-black/60" />
        <Dialog.Content
          data-testid={merge ? 'review-merge' : 'discard-work'}
          onOpenAutoFocus={(event) => { event.preventDefault(); cancel.current?.focus(); }}
          onCloseAutoFocus={(event) => event.preventDefault()}
          className="fixed left-1/2 top-1/2 z-[301] flex max-h-[85vh] w-[min(28rem,92vw)] flex-col -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-card p-4 text-sm text-foreground shadow-xl [overflow-wrap:anywhere]"
        >
          <Dialog.Title className="text-base font-semibold">
            {merge ? 'Review merge of ' + work.code : 'Discard this build of ' + work.code + '?'}
          </Dialog.Title>
          <Dialog.Description className="my-2 text-muted-foreground">
            {merge ? 'Compare the private copy with ' + work.branch + '. The project checks may run again. No agent starts.' : folder
              ? 'Its copy is deleted with everything in it. Nothing of it is in your project, and this cannot be undone.'
              : 'Its folder is already missing. This closes the record of the copy.'}
          </Dialog.Description>
          <div className="min-h-0 space-y-2 overflow-auto" tabIndex={0} role="group" aria-label={merge ? 'Changes under review' : 'What is lost'}>
            {folder && !holds && !unread && <p role="status" className="text-muted-foreground">Reading what this copy holds…</p>}
            {unread && <p role="alert" className="text-destructive">{unread}{!merge && ' Nothing can be discarded until it is known. Open the copy to look at it yourself.'}</p>}
            {holds && merge && <>
              <div className="rounded border border-border bg-muted p-3">
                <p>Destination · <strong>{work.branch}</strong> <code title={holds.destination}>{shortCommit(holds.destination)}</code></p>
                <ChangedFiles title={'Since ' + shortCommit(work.base)} summary={holds.projectChanges} />
              </div>
              <div className="rounded border border-border p-3">
                <p>Private copy · <code title={holds.commit}>{shortCommit(holds.commit)}</code></p>
                <ChangedFiles title="Changes in the copy" summary={holds} />
              </div>
              {approve && <p>Approval applies to <code>{approve}</code>{work.hold?.withoutTests ? ', without tests' : ''}.</p>}
              {!approve && work.hold?.withoutTests && <p>The tests run again. Nothing is approved without them.</p>}
            </>}
            {holds && !merge && (holds.count > 0
              ? <>
                  <p className="font-medium">{countWords(holds.count, 'file')} that {holds.count === 1 ? 'is' : 'are'} lost:</p>
                  <ul className="font-mono text-xs">{holds.files.map((name) => <li key={name}>{name}</li>)}</ul>
                  {holds.count > holds.files.length && <p>and {holds.count - holds.files.length} more</p>}
                </>
              : <p>The copy holds no changed files.</p>)}
            {holds && !merge && work.seal && <p className="text-muted-foreground">Saved result: {shortCommit(work.seal.commit)}, not merged into {work.branch}.</p>}
            <p className="text-xs text-muted-foreground">Copy: {work.path}</p>
            {!merge && <p className="text-xs text-muted-foreground">Your own files and the history of the run stay.</p>}
          </div>
          {sending && merge && <SlotWait live={live} />}
          {refused && <p role="alert" className="mt-3 text-destructive">{refused.message}{refused.notPaired && <> <PairLink /></>}</p>}
          <div className="mt-4 flex shrink-0 flex-wrap justify-end gap-2">
            <button ref={cancel} type="button" disabled={sending} onClick={onClose} className="min-h-11 rounded border border-border px-3 py-2 disabled:opacity-50">{refused ? 'Close' : 'Cancel'}</button>
            {unread && <button type="button" className="min-h-11 rounded border border-border px-3 py-2" onClick={() => setAsked((n) => n + 1)}>Try again</button>}
            {!refused && (
              <button type="button" disabled={!known || sending} onClick={confirm}
                className={'min-h-11 rounded border px-3 py-2 disabled:opacity-50 ' + (merge ? 'bg-primary text-primary-foreground' : 'border-destructive text-destructive')}>
                {sending ? (merge ? 'Merging…' : 'Discarding…') : action}
              </button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
