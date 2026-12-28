import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { countWords, discardWork, fetchWorkContents, shortCommit } from '../../lib/buildWork.js';

/**
 * The question before a private copy is deleted. It names what is lost, read from the folder itself at this moment: an unfinished
 * build has files that no record lists. As long as that is not known, nothing can be deleted. Cancel has the focus.
 */
export default function DiscardWork({ work, onClose, onDone }) {
  const [holds, setHolds] = useState(null);
  const [unread, setUnread] = useState(null);
  const [asked, setAsked] = useState(0);
  const [refused, setRefused] = useState(null);
  const [sending, setSending] = useState(false);
  const sent = useRef(false); // state comes a moment later than a second press
  const cancel = useRef(null);
  const { folder } = work;

  useEffect(() => {
    if (!folder) return undefined;
    let current = true;
    setHolds(null);
    setUnread(null);
    fetchWorkContents(work.id).then(
      (said) => { if (current) setHolds(said); },
      (error) => { if (current) setUnread(error.message); },
    );
    return () => { current = false; };
  }, [work.id, folder, asked]);

  const known = !folder || Boolean(holds);
  const discard = useCallback(async () => {
    if (sent.current || !known) return;
    sent.current = true;
    setSending(true);
    setRefused(null);
    try {
      const answer = await discardWork(work);
      onDone({ ok: true, answer });
    } catch (error) {
      // Compose may have changed the copy meanwhile: what the question says is then no longer true, so it is asked anew.
      setRefused(error.message);
      onDone({ ok: false, error });
    } finally { setSending(false); }
  }, [known, work, onDone]);

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !sending) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[300] bg-black/60" />
        <Dialog.Content
          data-testid="discard-work"
          onOpenAutoFocus={(event) => { event.preventDefault(); cancel.current?.focus(); }}
          onCloseAutoFocus={(event) => event.preventDefault()}
          className="fixed left-1/2 top-1/2 z-[301] flex max-h-[85vh] w-[min(28rem,92vw)] flex-col -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-card p-4 text-sm text-foreground shadow-xl [overflow-wrap:anywhere]"
        >
          <Dialog.Title className="text-base font-semibold">Discard this build of {work.code}?</Dialog.Title>
          <Dialog.Description className="my-2 text-muted-foreground">
            {folder
              ? 'Its copy is deleted with everything in it. Nothing of it is in your project, and this cannot be undone.'
              : 'Its folder is already missing. This closes the record of the copy.'}
          </Dialog.Description>
          <div className="min-h-0 space-y-2 overflow-auto" tabIndex={0} role="group" aria-label="What is lost">
            {folder && !holds && !unread && <p role="status" className="text-muted-foreground">Reading what this copy holds…</p>}
            {unread && <p role="alert" className="text-destructive">{unread} Nothing can be discarded until it is known. Open the copy to look at it yourself.</p>}
            {holds && (holds.count > 0
              ? <>
                  <p className="font-medium">{countWords(holds.count, 'file')} that {holds.count === 1 ? 'is' : 'are'} lost:</p>
                  <ul className="font-mono text-xs">{holds.files.map((name) => <li key={name}>{name}</li>)}</ul>
                  {holds.count > holds.files.length && <p>and {holds.count - holds.files.length} more</p>}
                </>
              : <p>The copy holds no changed files.</p>)}
            {holds && work.seal && <p className="text-muted-foreground">Saved result: {shortCommit(work.seal.commit)}, not merged into {work.branch}.</p>}
            <p className="text-xs text-muted-foreground">Copy: {work.path}</p>
            <p className="text-xs text-muted-foreground">Your own files and the history of the run stay.</p>
          </div>
          {refused && <p role="alert" className="mt-3 text-destructive">{refused}</p>}
          <div className="mt-4 flex shrink-0 flex-wrap justify-end gap-2">
            <button ref={cancel} type="button" disabled={sending} onClick={onClose} className="min-h-11 rounded border border-border px-3 py-2 disabled:opacity-50">{refused ? 'Close' : 'Cancel'}</button>
            {unread && <button type="button" className="min-h-11 rounded border border-border px-3 py-2" onClick={() => setAsked((n) => n + 1)}>Try again</button>}
            {!refused && (
              <button type="button" disabled={!known || sending} onClick={discard}
                className="min-h-11 rounded border border-destructive px-3 py-2 text-destructive disabled:opacity-50">
                {sending ? 'Discarding…' : 'Discard the work'}
              </button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
