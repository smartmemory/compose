import { newRequestKey } from './ideaReviewRequests.js';
import { guardUnsaved } from '../../lib/unsavedGuard.js';
import React, { useEffect, useRef, useState } from 'react';

// Unsent drafts, per form and project. Held in memory only: a reload forgets them, so the browser asks first.
const PENDING = 'compose:idea:pending:';
const waiting = new Map();
const holds = draft => hasWords(draft) || !!draft.unstored || !!draft.aside;

// The draft a form shows for a project. Words just typed before it was named go first; an older draft waits behind.
function draftFor(form, project, typed = {}) {
  if (!project) return {};
  const slot = JSON.stringify([form, project]);
  const kept = (waiting.get(slot) ?? []).filter(draft => draft !== typed && holds(draft));
  if (holds(typed)) kept.unshift(typed);
  if (!kept.length) kept.push({});
  waiting.set(slot, kept);
  return kept[0];
}

/** True while any form, shown or not, of any project keeps words that a reload of the page would lose. */
export function hasRetainedDrafts() {
  return [...waiting.values()].some(drafts => drafts.some(holds));
}

// A save not confirmed waits in tab storage, which outlives a reload but not a close. The browser asks the same for both.
function hasWaitingSave() {
  try { return Object.keys(sessionStorage).some(key => key.startsWith(PENDING)); }
  catch { return false; } // No tab storage: such a save waits in its draft, which hasRetainedDrafts counts.
}

guardUnsaved(() => hasRetainedDrafts() || hasWaitingSave());

/**
 * The draft a form writes into, for the project on screen. `turn` is the form's key: it changes when a known project
 * is left, so the first read naming one does not rebuild a form being typed in.
 */
export function useProjectDraft(form, project) {
  const [held, setHeld] = useState(() => ({ project, turn: 0, draft: draftFor(form, project) }));
  // Until the project is named the draft is in no project's list, so it is asked about here.
  useEffect(() => (held.project ? undefined : guardUnsaved(() => holds(held.draft))), [held]);
  if (held.project !== project) {
    const leaving = !!held.project;
    const draft = draftFor(form, project, leaving ? undefined : held.draft);
    // A form holding nothing is also rebuilt when an earlier draft is waiting for the project just named.
    const turn = leaving || (draft !== held.draft && holds(draft)) ? held.turn + 1 : held.turn;
    setHeld({ project, turn, draft });
  }
  return held;
}

/** The person cancelled: what the draft held is gone. */
export function emptyDraft(draft) {
  for (const name of Object.keys(draft)) delete draft[name];
}

/** False once this form has left the page: a save that finishes later must not act on whatever replaced it. */
export function useStillHere() {
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  return here;
}

/** True when any field of a draft holds words. */
export function hasWords(words) {
  return Object.values(words ?? {}).some(value => (Array.isArray(value) ? value.length : typeof value === 'string' && value.trim()));
}

// A save refused outright, turned back into fields. 'ui' is the desktop's own default, not typed words.
function wordsOf({ title, description, source, author, uncertainty, tags, cluster }) {
  return { title, description, source: source === 'ui' ? '' : source, author, uncertainty, tags, cluster };
}

function storedPending(slot, workspace, typed) {
  if (!workspace) return null;
  try {
    const draft = JSON.parse(sessionStorage.getItem(slot));
    if (draft?.workspace === workspace && draft?.requestKey && typeof draft.title === 'string') return draft;
  } catch { /* In-memory retries still work when tab storage is disabled. */ }
  // A save this tab could not store waits with the draft in memory.
  return typed?.unstored?.workspace === workspace ? typed.unstored : null;
}

// A newer draft set aside while the save it was typed behind, refused, is corrected. It lives with the draft, in memory
// only. `show` puts words into the fields.
function useSetAside(typed, pendingNow, show) {
  const [aside, setAside] = useState(() => {
    // The corrected draft was saved after its form had left: nothing is ahead of the newer one any more.
    if (typed?.aside && !pendingNow() && !hasWords(typed)) {
      Object.assign(typed, typed.aside);
      delete typed.aside;
    }
    return typed?.aside ?? null;
  });
  const keep = words => {
    if (typed) typed.aside = words;
    setAside(words);
  };
  /** The draft set aside returns to the fields. False when there is none. */
  const restore = form => {
    if (!aside) return false;
    if (typed) {
      Object.assign(typed, aside);
      delete typed.aside;
    }
    setAside(null);
    show(aside, form);
    return true;
  };
  return { aside, keep, restore };
}

// A pending request belongs to one workspace and one form in this browser tab. Reopening
// that form offers an explicit retry. Loading the page never submits a draft.
// `owner` names a question's capture; the main capture (desktop and phone) has none.
// The pending request and the words in the fields are separate drafts: neither is ever copied over the other.
export function useIdeaCapture(workspace, typed, owner) {
  const slot = PENDING + workspace + (owner ? ':' + owner : '');
  const here = useStillHere();
  const other = useSetAside(typed, () => storedPending(slot, workspace, typed), (words, form) => {
    fill(words);
    form.fill(words);
  });
  const [pending, setPending] = useState(() => storedPending(slot, workspace, typed));
  const [stored, setStored] = useState(!!pending);
  const [source, setSource] = useState(typed?.source ?? '');
  const [author, setAuthor] = useState(typed?.author ?? '');
  const [uncertainty, setUncertainty] = useState(typed?.uncertainty ?? '');
  const submitting = useRef(false);
  const [readFor, setReadFor] = useState(workspace);

  // The project can become known while the form is open: its unconfirmed save is looked up then.
  if (readFor !== workspace) {
    setReadFor(workspace);
    const found = storedPending(slot, workspace, typed);
    if (found) {
      setPending(found);
      setStored(true);
    }
  }

  function forget(key) {
    try {
      if (JSON.parse(sessionStorage.getItem(slot))?.requestKey === key) sessionStorage.removeItem(slot);
    } catch { /* Storage unavailable. */ }
    if (typed?.unstored?.requestKey === key) delete typed.unstored;
    setPending(null);
  }
  function fill(words) {
    setSource(words.source ?? '');
    setAuthor(words.author ?? '');
    setUncertainty(words.uncertainty ?? '');
  }
  const reset = () => fill({});
  /** True when other words wait behind an unconfirmed save. */
  const newer = words => !!pending && hasWords({ source, author, uncertainty, ...words });
  // `form` holds the fields the form keeps itself: their words, and how to fill them.
  async function send(submit, fields, form) {
    if (submitting.current) return false;
    const own = { source, author, uncertainty, ...form.words };
    const behind = newer(form.words);
    const args = pending ?? {
      ...fields, workspace, requestKey: newRequestKey(),
      source: source.trim() || fields.source, author: author.trim() || undefined,
      uncertainty: uncertainty.trim() || undefined,
    };
    submitting.current = true;
    setPending(args);
    // What is sent now lives in the pending request. Words beside an earlier one are left alone.
    if (!pending) {
      reset();
      form.fill({});
    }
    try {
      sessionStorage.setItem(slot, JSON.stringify(args));
      setStored(true);
    } catch {
      setStored(false);
      if (typed) typed.unstored = args;
    }
    try {
      const result = await submit(args);
      if (!result?.id) throw Error('No receipt received.');
      forget(args.requestKey);
      return here.current && other.restore(form) ? 'restored' : true;
    } catch (error) {
      // A refused save is editable again. Newer words behind it are set aside first. A form that has left the page
      // cannot show that, so the save stays waiting and is refused again where it can be seen.
      if (error.status === 400 && !(behind && (!here.current || other.aside))) {
        forget(args.requestKey);
        const back = pending ? wordsOf(args) : own;
        if (behind) other.keep(own);
        fill(back);
        form.fill(back);
        // The form may be gone by now; its draft still gets the words back.
        if (typed && (behind || !hasWords(typed))) Object.assign(typed, back);
      }
      throw error;
    } finally {
      submitting.current = false;
    }
  }
  return {
    pending, stored, source, author, uncertainty, setSource, setAuthor, setUncertainty,
    send, reset, newer, discard: () => forget(pending?.requestKey),
    aside: !!other.aside, restore: other.restore,
  };
}

export function CaptureDetails({ capture, mobile }) {
  const style = mobile ? 'm-sheet-input' : 'w-full rounded border bg-background px-2 py-1 text-xs';
  const labelStyle = { display: 'grid', gap: 5, marginTop: 10, minWidth: 0 };
  return (
    <details className={mobile ? 'm-sheet-section' : 'text-xs'} open={!!capture.pending || capture.aside}>
      <summary style={{ cursor: 'pointer', paddingBlock: 6 }}>Source, author and open questions</summary>
      <label style={labelStyle}>Source<input className={style} value={capture.pending ? capture.pending.source ?? '' : capture.source}
        onChange={e => capture.setSource(e.target.value)} placeholder="Link or reference" /></label>
      <label style={labelStyle}>Author<input className={style} value={capture.pending ? capture.pending.author ?? '' : capture.author} maxLength={160}
        onChange={e => capture.setAuthor(e.target.value)} placeholder="Who suggested it?" /></label>
      <label style={labelStyle}>Open questions<textarea className={style} value={capture.pending ? capture.pending.uncertainty ?? '' : capture.uncertainty} rows={2} maxLength={2000}
        onChange={e => capture.setUncertainty(e.target.value)} placeholder="What still needs checking?" /></label>
    </details>
  );
}

/** Said beside the buttons: the person is looking there when a refusal swaps the words in the fields. */
export function CaptureAside({ capture, mobile }) {
  if (!capture.aside) return null;
  return (
    <div role="status" data-testid="capture-aside"
      style={{ fontSize: mobile ? 13 : 11, lineHeight: 1.5, paddingInline: mobile ? 16 : 0, paddingBlock: mobile ? 6 : 0 }}>
      Your newer draft is kept on this page. It returns once this one is saved or dropped.
    </div>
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
