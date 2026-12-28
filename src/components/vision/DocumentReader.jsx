/**
 * DocumentReader: one document of the project in a dialog, with the version that is read (A14-F1, A14-F2; contract
 * docs/features/COMP-ROOM-LIBRARY/document-read-contract.json). The one reader for a feature's Files list and, while the Wiki
 * is off, for every document link of the cockpit (App.jsx `navigateToWiki`).
 *
 * The text stays the one that was opened. While it is open the file is looked at again: when its text has changed, or the
 * file is gone, the reader says so and offers the newest text. It never swaps the text by itself.
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { wsFetch } from '../../lib/wsFetch.js';
import { isDocPath, isSafeRepoPath } from '../../lib/entityParts.js';

const CHECK_EVERY_MS = 20_000;

/** Whether this reader can open `path`: a Markdown document inside the project. */
export const readsDocument = (path) => isSafeRepoPath(path) && isDocPath(path);

// ---------------------------------------------------------------------------
// 1. Reading
// ---------------------------------------------------------------------------

const get = (url, params) => wsFetch(url + '?' + new URLSearchParams(params));

/** `{ data }`, or `{ error, sentence? }` with the status of the refusal. */
async function read(feature, path, revision) {
  const response = await get('/api/file', feature ? { feature, path, revision } : { path });
  if (!response.ok) {
    const refusal = response.status === 403 ? await response.json().catch(() => null) : null;
    return { error: response.status, sentence: refusal?.code === 'ComputerOnly' ? refusal.error : undefined };
  }
  const data = await response.json();
  const asked = data?.path === path && typeof data.content === 'string' &&
    (!feature || (data.feature === feature && data.revision === revision));
  return asked ? { data } : { error: 'other' };
}

/** The file as it is now. A feature's document is asked for by its mark, so a changed one is looked up again first. */
async function readNow(feature, path, revision) {
  const same = await read(feature, path, revision);
  if (!feature || same.error !== 409) return same;
  const response = await get('/api/files', { feature });
  if (!response.ok) return { error: response.status };
  const file = (await response.json()).files?.find((entry) => entry.path === path);
  return file?.revision ? read(feature, path, file.revision) : { error: 404 };
}

const sameText = (a, b) => (a.version && b.version ? a.version === b.version : a.content === b.content);

function problem({ error, sentence }) {
  if (error === 413) return 'This document exceeds the 1 MB preview limit.';
  if (error === 409) return 'Document changed. Refresh files before opening it again.';
  if (error === 404) return 'This document is not in the project any more, or never was.';
  return sentence ?? 'This version is unavailable.';
}

// ---------------------------------------------------------------------------
// 2. The dialog
// ---------------------------------------------------------------------------

function Moved({ later, open }) {
  return (
    <p role="status" data-testid="document-moved" className="mb-3 rounded border border-amber-400/30 bg-amber-400/10 px-2 py-1 text-sm">
      {later.data
        ? <>The file has changed since. This is the older version.
          {' '}<button type="button" className="underline" onClick={() => open(later)}>Read the newest version</button></>
        : 'The file is not there any more. This is the version you opened.'}
    </p>
  );
}

export default function DocumentReader({ feature, path, revision, close, refresh }) {
  const dialog = useRef(null);
  const [visit, setVisit] = useState(0);
  const [shown, setShown] = useState(null);
  const [later, setLater] = useState(null); // what the file is now, when that is not what is shown

  useLayoutEffect(() => {
    const el = dialog.current;
    const source = document.activeElement;
    el.showModal();
    return () => { el.close(); source?.focus(); };
  }, []);

  useEffect(() => {
    let live = true;
    setShown(null);
    setLater(null);
    read(feature, path, revision).catch(() => ({ error: 'unavailable' })).then((answer) => { if (live) setShown(answer); });
    return () => { live = false; };
  }, [feature, path, revision, visit]);

  const data = shown?.data;
  useEffect(() => {
    if (!data) return undefined;
    let live = true;
    let busy = false;
    const look = async () => {
      if (busy || document.hidden) return;
      busy = true;
      const now = await readNow(feature, path, data.revision).catch(() => null); // no answer says nothing about the file
      busy = false;
      if (!live || !now) return;
      if (now.data) setLater(sameText(now.data, data) ? null : now);
      else if (now.error === 404) setLater(now);
    };
    const timer = setInterval(look, CHECK_EVERY_MS);
    window.addEventListener('focus', look);
    return () => { live = false; clearInterval(timer); window.removeEventListener('focus', look); };
  }, [feature, path, data]);

  return (
    <dialog ref={dialog} onCancel={close} aria-label={path} data-testid="document-reader"
      className="m-auto w-[min(52rem,94vw)] max-h-[88dvh] rounded-lg bg-background text-foreground border border-border backdrop:bg-black/50">
      <div className="sticky top-0 bg-background p-3 flex items-center justify-between gap-3 border-b border-border">
        <div className="min-w-0">
          <strong className="text-sm break-all">{path}</strong>
          {data && <small className="block text-muted-foreground" data-testid="document-version" title={data.version}>
            {data.version ? 'Version ' + data.version.slice(0, 12) : 'Version unknown'}
          </small>}
        </div>
        <button type="button" className="p-2 text-sky-500" onClick={close}>Close</button>
      </div>
      <div className="p-4">
        {!shown && <p role="status">Reading document…</p>}
        {later && <Moved later={later} open={(answer) => { setShown(answer); setLater(null); }} />}
        {data?.content === '' && <p role="status">This file is empty.</p>}
        {data && <pre className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm">{data.content}</pre>}
        {shown && !data && <div role="alert">
          {problem(shown)}
          <button type="button" className="p-2 underline" onClick={refresh ?? (() => setVisit((n) => n + 1))}>{refresh ? 'Refresh files' : 'Try again'}</button>
        </div>}
      </div>
    </dialog>
  );
}
