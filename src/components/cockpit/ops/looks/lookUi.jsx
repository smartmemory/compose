/**
 * lookUi.jsx — the small parts every look shares (COMP-PLAN-LOOK-1): a block, a labelled group of blocks, the
 * loading / empty / error states, and the box-size hook the looks scale their squares by.
 */
import React, { useEffect, useState } from 'react';
import { LOOK_STATES } from '../lookData.js';

export const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-1 focus-visible:ring-offset-background';

/** Accessible name of a block: what a screen reader and the hover tip lead with. */
export function blockLabel(item) {
  const link = item.linkState === 'unlinked' ? ', unlinked' : item.linkState === 'unknown' ? ', roadmap not checked'
    : item.linkState === 'ambiguous' ? ', roadmap ambiguous' : '';
  return `${item.name}, ${LOOK_STATES[item.state].label}, ${item.id}${link}`;
}

/** `data-linked`: 1 linked, 0 unlinked (dashed outline), ? lookup unavailable (dotted outline), a ambiguous (double outline). */
export const linkAttr = (item) => (item.linkState === 'unknown' ? '?' : item.linkState === 'ambiguous' ? 'a' : item.linked ? '1' : '0');
/** The outline class of a block's link state (fix r1: Board cards carry it too). */
export const linkOutline = (item) => (item.linkState === 'unlinked' ? 'border border-dashed border-foreground/80'
  : item.linkState === 'unknown' ? 'border border-dotted border-foreground/60'
  : item.linkState === 'ambiguous' ? 'border-[3px] border-double border-foreground/70' : '');

/** One unit-day as a square button. Enter or click opens it; hover or focus shows its tip. */
export function Block({ item, size, ui }) {
  const st = LOOK_STATES[item.state];
  return (
    <button
      type="button"
      data-testid="look-block"
      data-key={item.key}
      data-linked={linkAttr(item)}
      aria-label={blockLabel(item)}
      onClick={(e) => ui.open(item, e.currentTarget)}
      onMouseEnter={(e) => ui.hover(item, e.currentTarget)}
      onMouseLeave={ui.unhover}
      onFocus={(e) => ui.hover(item, e.currentTarget)}
      onBlur={ui.unhover}
      className={`inline-block rounded-[2px] p-0 hover:outline hover:outline-1 hover:outline-foreground ${FOCUS} ${linkOutline(item)}`}
      style={{ width: size, height: size, background: st.color }}
    />
  );
}

export function Group({ label, items, size, ui, note }) {
  return (
    <div className="mb-1.5 min-w-0">
      <div className="text-[11px] text-muted-foreground mb-0.5">{label} <b className="text-foreground">{note ?? items.length}</b></div>
      <div className="flex flex-wrap gap-0.5">{items.map((i) => <Block key={i.key} item={i} size={size} ui={ui} />)}</div>
    </div>
  );
}

/** Loading, empty and error, the same three in every look. */
export function LookState({ kind, look, message, onRetry }) {
  if (kind === 'loading') {
    return (
      <div role="status" data-testid={`look-loading-${look}`} className="h-full min-h-[120px] rounded-md bg-muted animate-pulse motion-reduce:animate-none flex items-center justify-center text-sm text-muted-foreground">
        Loading live work...
      </div>
    );
  }
  if (kind === 'error') {
    return (
      <div role="alert" data-testid={`look-error-${look}`} className="p-4 text-sm space-y-2">
        <div>Could not load live work: {message}</div>
        <button type="button" onClick={onRetry} className={`rounded-md border px-3 py-1 text-xs hover:bg-muted ${FOCUS}`}>Retry</button>
      </div>
    );
  }
  return <div data-testid={`look-empty-${look}`} className="p-4 text-sm text-muted-foreground">{message}</div>;
}

/** Width and height of a box, kept fresh on resize (ResizeObserver; a fixed guess where there is none, as in jsdom). */
export function useBox(ref) {
  const [box, setBox] = useState({ w: 1000, h: 520 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0) setBox({ w: r.width, h: r.height }); };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return box;
}

export function Zone({ title, sub, count, children, className = '', testId }) {
  return (
    <section data-testid={testId} className={`min-w-0 min-h-0 flex flex-col rounded-md border border-border bg-card/40 p-1.5 ${className}`}>
      <div className="text-xs font-bold mb-1 shrink-0">{title} {sub && <span className="font-normal text-muted-foreground">{sub}</span>} {count != null && <b>{count}</b>}</div>
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>
    </section>
  );
}
