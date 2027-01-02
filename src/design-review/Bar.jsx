// The one bar above a mockup: where am I, which version and moment, what can I do. In a comparison it has a half above each version.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import useDismissable from '../components/cockpit/useDismissable.js';
import { button } from '../components/shared/RecordDiscussions.jsx';

export const act = button + ' shrink-0 whitespace-nowrap';
export const pick = 'h-7 truncate rounded border border-border bg-background px-1.5 text-foreground';
/** Names and lists give way before the bar takes a second line: they start small and grow into what is left. */
const GIVES = ' min-w-0 flex-[5_1_3.5rem] ';
const item = 'block w-full rounded px-2 py-1.5 text-left hover:bg-accent disabled:opacity-60';

/** A button of the bar with more behind it. What is inside stays in the page while closed, so a pane can put its part there. */
export function More({ label, name = label, end = false, mark = false, children }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const panel = useRef(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, root, close, { returnFocus: true });
  useEffect(() => {
    if (!open) return undefined;
    // Not a React handler: a part that a pane puts here is the pane's child, and its clicks would go there.
    const chosen = ({ target }) => { if (target.closest('button')) { root.current.querySelector('button').focus(); close(); } };
    const inside = panel.current;
    inside.addEventListener('click', chosen);
    window.addEventListener('blur', close); // a click into the mockup is not heard here, only that the focus left
    return () => { inside.removeEventListener('click', chosen); window.removeEventListener('blur', close); };
  }, [open, close]);
  return <div ref={root} className="relative shrink-0">
    <button type="button" className={act + (mark ? ' border-amber-600' : '')} aria-label={name} title={name} aria-expanded={open} onClick={() => setOpen((was) => !was)}>{label}</button>
    <div ref={panel} className={(open ? '' : 'hidden ') + (end ? 'right-0' : 'left-0') + ' absolute top-full z-50 mt-1 w-72 space-y-1 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-lg'}>{children}</div>
  </div>;
}

export function Item(props) {
  return <button type="button" className={item} {...props} />;
}

/** The places in the bar and in its menu where the pane of a revision puts its own controls. Answers [spots, Spot's onSpot]. */
export function useSpots() {
  const [spots, setSpots] = useState({});
  return [spots, useCallback((id, element) => setSpots((was) => ({ ...was, [id]: element })), [])];
}
function Spot({ id, onSpot }) {
  return <div ref={useCallback((element) => onSpot(id, element), [id, onSpot])} className="contents" />;
}

function Where({ place, mockups, mockup, comparing, leave }) {
  return <>
    <button type="button" className={act + ' inline-flex items-center gap-1 pl-1'} title="All mockups" onClick={() => leave({})}><ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" /><span className={comparing ? 'sr-only' : ''}>All mockups</span></button>
    <h2 className={comparing ? 'sr-only' : GIVES + 'max-w-max truncate text-sm font-medium'} title={place.feature}><span className="sr-only">Mockups of </span>{place.feature}</h2>
    {mockups.length > 0 && <select aria-label="Mockup" title={mockup?.title} className={pick + GIVES + 'max-w-max'} value={mockup?.id ?? ''} onChange={(event) => leave({ feature: place.feature, mockup: event.target.value })}>
      {!mockup && <option value="">Choose…</option>}
      {mockups.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}</select>}
  </>;
}

/** The revision the address names can be changed here. The one beside it in a comparison is only named. */
function Version({ mockup, revision, row, comparing, place, go, leave }) {
  const number = (hash) => mockup.revisions.findIndex((one) => one.hash === hash) + 1;
  if (row !== revision) return <strong className="shrink-0 font-medium">Revision {number(row.hash)}</strong>;
  const beside = mockup.revisions.find((one) => one.successorOf === row.hash)?.hash ?? row.successorOf;
  return <>
    <select aria-label="Revision" className={pick + GIVES + 'max-w-max'} value={row.hash} onChange={(event) => leave({ ...place, mockup: mockup.id, revision: event.target.value, other: null, at: null })}>
      {mockup.revisions.map((one, index) => <option key={one.hash} value={one.hash}>{`Revision ${index + 1}${one === mockup.revisions.at(-1) ? ' (latest)' : ''}`}</option>)}</select>
    {beside && !comparing && <button type="button" className={act} onClick={() => go({ ...place, mockup: mockup.id, revision: row.hash, other: beside })}>Compare with revision {number(beside)}</button>}
  </>;
}

/** `shown` are the revisions on the page, left to right. None while there is no mockup to show. */
export function Bar({ place, mockups, mockup, revision, shown, go, leave, add, onSpot }) {
  const comparing = shown.length > 1;
  const halves = shown.length ? shown : [null];
  return <div role="group" aria-label="Mockup controls" className="sticky top-0 z-30 flex flex-col gap-x-6 gap-y-1 border-b border-border bg-background px-4 py-1.5 lg:flex-row" data-bar>
    {halves.map((row, index) => <div key={row?.hash ?? 'none'} className="flex min-w-0 flex-1 basis-0 flex-wrap items-center gap-x-2 gap-y-1">
      {index === 0 && <Where {...{ place, mockups, mockup, comparing, leave }} />}
      {row && <><span aria-hidden="true" className={index === 0 ? 'h-4 border-l border-border' : 'hidden'} /><Version {...{ mockup, revision, row, comparing, place, go, leave }} /><Spot id={row.hash} onSpot={onSpot} /></>}
      {index === halves.length - 1 && <>
        {comparing && <button type="button" className={act} onClick={() => leave({ ...place, other: null })}>End comparison</button>}
        {add && !mockup && <button type="button" className={act} onClick={() => add({ mockup: null })}>Add a mockup</button>}
        {mockup && <More label="More" end>
          <Item onClick={() => add({ mockup })}>Add a revision</Item>
          <Item onClick={() => add({ mockup: null })}>Add a mockup</Item>
          {shown.map((one) => <Spot key={one.hash} id={'more ' + one.hash} onSpot={onSpot} />)}
        </More>}</>}
    </div>)}
  </div>;
}
