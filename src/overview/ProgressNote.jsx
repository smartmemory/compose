import React, { useId, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { useWorkspaceRead } from '../components/roadmap/reader/useReader.js';
import { isRemoteMode } from '../lib/wsUrl.js';

// Only a cited, versioned text note in the selected workspace is a candidate
// for the existing file viewer. An unsupported reference stays a reference.
export function isProgressNote(event) {
  const path = event?.evidence;
  return event?.op === 'progress' && typeof event.progressVersion === 'string' &&
    /^[a-f0-9]{64}$/.test(event.progressVersion) && typeof path === 'string' &&
    /\.(?:md|markdown|txt)$/i.test(path) && !/[\\\x00-\x1f:]/.test(path) &&
    path.split('/').every(part => part && !part.startsWith('.'));
}

export function ProgressNote({ event, handoffs, subject }) {
  if (!event?.evidence) return null;
  const canOpen = subject.workspace && handoffs.workspace === subject.workspace && !handoffs.stale &&
    !isRemoteMode() && isProgressNote(event);
  return <div className="handoff-reference">
    <small>Last progress · {event.evidence}</small>
    {canOpen ? <Note key={JSON.stringify([subject.workspace, subject.project, subject.work, event.attempt,
      event.at, event.actor, event.evidence, event.progressVersion])} workspace={subject.workspace} event={event} />
      : <small>{handoffs.stale ? 'Refresh the handoff before opening its note.' : 'Only the reference is available here.'}</small>}
  </div>;
}

// An absent response is still loading. A completed response must identify
// both the cited path and the original version before any text is shown.
export function recordedNote(source, event) {
  const file = source.data;
  if (!source.error && !source.none && !('data' in source)) return {};
  if (source.error || source.none || file?.path !== event.evidence ||
      typeof file?.content !== 'string' || !file?.version) {
    return { issue: 'This note is unavailable.' };
  }
  if (file.version !== event.progressVersion) {
    return { issue: 'This file has changed since the update. The recorded text is unavailable.' };
  }
  return { text: file.content };
}

function Note({ workspace, event }) {
  const id = useId();
  const button = useRef(null);
  const [open, toggle] = useState(false);
  const [revision, refresh] = useState(0);
  const path = '/api/file?' + new URLSearchParams({ path: event.evidence });
  const source = useWorkspaceRead(workspace, open ? path : null, revision);
  const { issue, text } = recordedNote(source, event);
  return <>
    <button ref={button} type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => {
      if (!open) refresh(n => n + 1);
      toggle(!open);
    }}>
      <FileText aria-hidden="true" /> {open ? 'Hide progress note' : 'Read progress note'}
    </button>
    {open && <section id={id} aria-label="Recorded progress" aria-live="polite">
      {issue ? <>
        <p className="caution">{issue}</p>
        <button type="button" onClick={() => {
          button.current?.focus({ preventScroll: true });
          refresh(n => n + 1);
        }}>Check again</button>
      </> : text == null ? <p>Checking the recorded version…</p> : <>
        <small>Matches the recorded version</small>
        <blockquote>{text.trim() ? text : 'The recorded note is empty.'}</blockquote>
      </>}
    </section>}
  </>;
}
