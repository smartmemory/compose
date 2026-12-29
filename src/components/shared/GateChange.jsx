/**
 * GateChange.jsx: what an approval is about: the version before, the version after and the difference
 * (COMP-ROOM-REVIEW 093). Read only, it decides nothing. The same part is used in the alert drawer, the item panel, the
 * dashboard, the phone and the page of one fixed address (GatePage.jsx).
 * `ov-plain`: the Overview gives bare links and paragraphs a room's spacing, this part keeps its own (overview.css).
 * It reads again whenever the version an answer has to name changes, so a person never sees the lines of an older text.
 */
import React from 'react';
import { getWorkspaceId, wsFetch } from '../../lib/wsFetch.js';
import { afterWords, beforeWords, changeSentence, changeUrl, fileTitle, gatePagePath, patchLines } from '../../lib/gateChange.js';
import { windowLink } from '../WindowHistory.jsx';

const LINES_SHOWN = 400;
const LINK = 'underline underline-offset-2 hover:no-underline';
const LINE = {
  added: ['+', 'bg-success/15 text-success'],
  removed: ['-', 'bg-destructive/15 text-destructive'],
  same: [' ', 'text-muted-foreground'],
  place: ['', 'bg-muted/50 text-muted-foreground'],
};

// ---------------------------------------------------------------------------
// 1. Reading
// ---------------------------------------------------------------------------

/** `{ body, error, again }` of one address. A reply for an earlier `seen` is never shown. */
export function useRead(url, seen) {
  const key = url && `${url} ${seen ?? ''}`;
  const [reply, setReply] = React.useState(null);
  const [visit, setVisit] = React.useState(0);
  React.useEffect(() => {
    if (!key) return undefined;
    let live = true;
    const say = (rest) => { if (live) setReply({ key, ...rest }); };
    (async () => {
      const res = await wsFetch(url);
      if (res.status === 404) return say({ error: 'This version is not there.' });
      if (!res.ok) return say({ error: 'What changed could not be loaded.' });
      return say({ body: await res.json() });
    })().catch(() => say({ error: 'What changed could not be loaded.' }));
    return () => { live = false; };
  }, [key, url, visit]);
  const current = reply?.key === key ? reply : null;
  return { body: current?.body, error: current?.error, again: () => { setReply(null); setVisit((n) => n + 1); } };
}

// ---------------------------------------------------------------------------
// 2. Parts
// ---------------------------------------------------------------------------

function OpenPage({ change, part, version, children }) {
  return (
    <a className={LINK} target="_blank" rel="noreferrer" data-testid={`gate-change-open-${part}`}
      href={`/${windowLink({ path: gatePagePath(change, part, version) }, getWorkspaceId() ?? '')}`}>{children}</a>
  );
}

function Version({ title, words, change, part, side, pages }) {
  return (
    <div className="min-w-0 rounded border border-border bg-muted/30 px-2 py-1" data-testid={`gate-change-${part}`}>
      <p className="font-medium text-foreground">{title}</p>
      <p className="text-muted-foreground">{words}</p>
      <p className="text-muted-foreground" title={side.version}>{side.version ? `Version ${side.version.slice(0, 12)}` : 'Version unknown'}</p>
      {pages && side.address && <OpenPage change={change} part={part} version={side.version}>Open this version</OpenPage>}
      {!pages && side.text != null && (
        <details>
          <summary>Read this version</summary>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap" style={{ overflowWrap: 'anywhere' }}>{side.text}</pre>
        </details>
      )}
    </div>
  );
}

function Lines({ patch, whole }) {
  const lines = React.useMemo(() => patchLines(patch), [patch]);
  const [all, setAll] = React.useState(whole);
  const shown = all ? lines : lines.slice(0, LINES_SHOWN);
  return (
    <div className={`overflow-auto rounded border border-border ${whole ? '' : 'max-h-64'}`} data-testid="gate-change-lines" tabIndex={0} aria-label="Changed lines">
      <pre className="font-mono text-[11px] leading-relaxed">
        {shown.map((line, i) => {
          const [sign, look] = LINE[line.kind];
          return <div key={i} className={`whitespace-pre-wrap px-2 ${look}`} style={{ overflowWrap: 'anywhere' }}>{sign && `${sign} `}{line.text}</div>;
        })}
      </pre>
      {shown.length < lines.length && (
        <button type="button" className={`px-2 py-1 ${LINK}`} onClick={() => setAll(true)}>Show all {lines.length} lines</button>
      )}
    </div>
  );
}

function Difference({ change, pages, whole }) {
  const { added, removed, patch, address } = change.difference;
  return (
    <>
      <p className="flex flex-wrap items-center gap-x-2">
        {patch === null
          ? <span>The two versions are too far apart to compare here. Read them one by one.</span>
          : <span data-testid="gate-change-counts">
            <span className="text-success">{added} {added === 1 ? 'line' : 'lines'} added</span>{', '}
            <span className="text-destructive">{removed} {removed === 1 ? 'line' : 'lines'} removed</span>
          </span>}
        {pages && address && <OpenPage change={change} part="difference" version={change.after.version}>Open this difference</OpenPage>}
      </p>
      {patch !== null && <Lines patch={patch} whole={whole} />}
    </>
  );
}

/** One answer of the service. `pages`: offer the pages of the fixed addresses. `whole`: a page of its own, not a small box. */
export function ChangeView({ change, pages = true, whole = false }) {
  if (!change || change.state === 'no_file') return null;
  const { before, after } = change;
  const sentence = changeSentence(change);
  const name = fileTitle(change);
  return (
    <section className="flex min-w-0 flex-col gap-1.5 text-[11px]" data-testid="gate-change" data-state={change.state}>
      <h4 className="font-medium text-foreground" style={{ overflowWrap: 'anywhere' }}>{name ? `What changed in ${name}` : 'What changed'}</h4>
      {(before || after) && (
        <div className="grid gap-1.5 sm:grid-cols-2">
          {before && <Version title="Before" words={beforeWords(before)} change={change} part="before" side={before} pages={pages} />}
          {after && <Version title={before ? 'After' : 'This version'} words={afterWords(after, whole)} change={change} part="after" side={after} pages={pages} />}
        </div>
      )}
      {sentence && <p data-testid="gate-change-sentence">{sentence}</p>}
      {change.difference && <Difference key={change.difference.address} change={change} pages={pages} whole={whole} />}
    </section>
  );
}

// ---------------------------------------------------------------------------
// 3. One gate
// ---------------------------------------------------------------------------

/**
 * @param {object} props.gate the gate as the store holds it
 * @param {boolean} [props.closed] start as a button, for a list of answered gates
 * @param {boolean} [props.pages] false where a second window has no place (the phone)
 */
export default function GateChange({ gate, closed = false, pages = true, onReading }) {
  const [open, setOpen] = React.useState(!closed);
  const wanted = !!gate?.artifact;
  const { body, error, again } = useRead(wanted && open ? changeUrl(gate.id) : null, `${gate?.status} ${gate?.reviewVersion}`);
  React.useEffect(() => { onReading?.(body ?? null); }, [body, onReading]);
  if (!wanted) return closed || !gate ? null : <p className="text-[11px] text-muted-foreground" data-testid="no-document">No document is linked to this approval.</p>;
  return (
    <div className="ov-plain min-w-0 text-[11px]">
      {closed && (
        <button type="button" className={LINK} aria-expanded={open} data-testid="gate-change-toggle" onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide what changed' : 'What changed'}
        </button>
      )}
      {open && !body && !error && <p role="status" className="text-muted-foreground">Loading what changed…</p>}
      {open && error && <p role="alert">{error} <button type="button" className={LINK} onClick={again}>Try again</button></p>}
      {open && <ChangeView change={body} pages={pages} />}
    </div>
  );
}
