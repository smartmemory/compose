/**
 * SourceCite.jsx — COMP-EFFORTS-UNFOLD-1 (N8): a sentence that shows its source on focus or click. No cites = plain text.
 * COMP-OVERVIEW-1 fix r2 (Astra Q4): the source panel stays inside the window on every width (measured after it opens
 * and again after layout settles), wraps long paths, scrolls by keyboard when tall, and a click or tap pins it open so
 * touch users can read and scroll it. A02-F5: hover opens nothing (the panel covered the rows below a passing pointer), and
 * focus leaving the sentence and its panel closes it, pinned or not. A cite that drifted shows its note, and
 * one that no source states any more says "unavailable", never a wrong line.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { getWorkspaceId } from '../../../lib/wsFetch.js';
import { readCite } from './useSourceReads.js';
import { notLoadedWords } from '../../../lib/sourceWords.js';

const EDGE_PX = 8;

/**
 * Shift a panel left so its right edge stays EDGE_PX inside the bound (the window, or a clipping container's right
 * edge); never past the bound's left edge. `rect` is the panel's unshifted box.
 */
export function clampShift(rect, rightBound, leftBound = 0) {
  const over = rect.right - (rightBound - EDGE_PX);
  if (over <= 0) return 0;
  return -Math.min(over, Math.max(0, rect.left - (leftBound + EDGE_PX)));
}

/** The visible horizontal span for a panel: the window, narrowed by every ancestor that clips its overflow. */
export function visibleSpan(el, viewportWidth) {
  let left = 0;
  let right = viewportWidth;
  for (let n = el?.parentElement; n && n !== document.body; n = n.parentElement) {
    const ox = getComputedStyle(n).overflowX;
    if (ox === 'visible') continue;
    const b = n.getBoundingClientRect();
    left = Math.max(left, b.left);
    right = Math.min(right, b.right);
  }
  return { left, right };
}

function Read({ c, r }) {
  if (!r.ok) return <>{notLoadedWords(`Source ${c} could not be read.`, r.why)}</>;
  const d = r.data;
  return (
    <>
      <span className="text-foreground whitespace-pre-wrap">{d.text}</span>
      {d.path ? <span> ({d.path}{d.line ? ':' + d.line : ''})</span> : null}
      {d.provenance ? <span className="block">From {d.provenance}.</span> : null}
      {d.note ? <span className="block" data-testid="source-cite-note">Note: {d.note}.</span> : null}
    </>
  );
}

export default function SourceCite({ text, cites = [], className = '', as: Tag = 'span' }) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [reads, setReads] = useState(null);
  const [shift, setShift] = useState(0);
  const [maxW, setMaxW] = useState(null); // px: the visible span less both margins, when a container is narrower than the panel
  const pop = useRef(null);
  const wrap = useRef(null);
  const quiet = useRef(false); // focus handed back by Escape must not reopen the panel
  const applied = useRef(0); // the shift on the panel now, so a re-measure works from the unshifted box
  const show = () => setOpen(true);
  // Polls can replace a source while the same button stays focused or pinned.
  // Compare the ordered citations, since callers often rebuild arrays on render.
  const owner = getWorkspaceId();
  const source = JSON.stringify(cites);
  useLayoutEffect(() => {
    setReads(null);
    if (!open) return undefined;
    let active = true;
    Promise.all(JSON.parse(source).map(async (c) => ({ c, r: await readCite(c) }))).then((result) => {
      if (active && owner === getWorkspaceId()) setReads(result);
    });
    return () => { active = false; };
  }, [open, owner, source]);
  const close = () => { setOpen(false); setPinned(false); applied.current = 0; setShift(0); setMaxW(null); };
  // measure after open, after the read lands and once more after animation and layout settle
  useLayoutEffect(() => {
    if (!open || !pop.current || typeof window === 'undefined') return undefined;
    // Real use (fix r2 session) found the 250 ms re-measure cleared the transform in the DOM and then set the same
    // shift, so React never put it back and the panel ran off the right edge. Measure from the unshifted box instead.
    const place = () => {
      if (!pop.current) return;
      const span = visibleSpan(pop.current, window.innerWidth);
      const room = Math.max(120, Math.floor(span.right - span.left - 2 * EDGE_PX));
      // a panel wider than the span cannot be shifted inside it: narrow it first (it wraps), then measure
      if (pop.current.getBoundingClientRect().width > room) { pop.current.style.maxWidth = room + 'px'; setMaxW(room); }
      const r = pop.current.getBoundingClientRect();
      const next = clampShift({ left: r.left - applied.current, right: r.right - applied.current }, span.right, span.left);
      applied.current = next;
      setShift(next);
    };
    place();
    const t = setTimeout(place, 250);
    window.addEventListener('resize', place);
    return () => { clearTimeout(t); window.removeEventListener('resize', place); };
  }, [open, reads]);
  if (!cites.length) return <Tag className={className}>{text}</Tag>;
  const inside = (el) => !!(el && wrap.current?.contains(el));
  return (
    <Tag ref={wrap} className={'relative ' + className}>
      <span
        role="button" tabIndex={0} className="cursor-pointer underline decoration-dotted decoration-muted-foreground/40 underline-offset-2"
        aria-label={'Source of: ' + text} aria-expanded={open} data-testid="source-cite"
        onFocus={() => { if (quiet.current) { quiet.current = false; return; } show(); }} onBlur={(e) => { if (!inside(e.relatedTarget)) close(); }}
        onClick={() => { if (pinned) close(); else { setPinned(true); show(); } }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (pinned) close(); else { setPinned(true); show(); } }
          if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); close(); }
        }}
      >{text}</span>
      {open && (
        <span
          ref={pop} role="tooltip" tabIndex={0} data-testid="source-cite-pop"
          onBlur={(e) => { if (!inside(e.relatedTarget)) close(); }}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); quiet.current = true; wrap.current?.querySelector('[data-testid="source-cite"]')?.focus(); quiet.current = false; } }}
          style={shift || maxW ? { ...(shift ? { transform: 'translateX(' + shift + 'px)' } : {}), ...(maxW ? { maxWidth: maxW + 'px' } : {}) } : undefined}
          className="absolute left-0 top-full z-20 mt-1 block w-max max-w-[min(32rem,calc(100vw-1rem))] max-h-[60vh] overflow-y-auto rounded border border-border bg-background p-2 text-[11px] leading-snug text-muted-foreground shadow-lg [overflow-wrap:anywhere]"
        >
          {reads == null ? 'Reading the source…' : reads.map(({ c, r }) => (
            <span key={c} className="block"><Read c={c} r={r} /></span>
          ))}
        </span>
      )}
    </Tag>
  );
}
