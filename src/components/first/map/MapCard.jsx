/**
 * MapCard.jsx — COMP-TAB-MAP-1: one card on the map. The name, the state IN WORDS (the left bar's colour never stands
 * alone, N2), one sourced sentence that rewrites in place when it changes (N4), and the shared visual with its words.
 * Three kinds: an effort, an open ask that holds one, and "Also moving" (each folded effort named and one click away).
 */
import { useRef } from 'react';
import { changeIdOf, useEffortsContext } from '../shared/EffortsContext.js';
import EffortVisual from '../shared/EffortVisual.jsx';
import Rewrite from '../shared/Rewrite.jsx';
import SourceCite from '../shared/SourceCite.jsx';
import { STATE_WORDS } from '../shared/unfoldLayers.js';

export const BAR = { you: 'bg-amber-500', held: 'bg-red-500', moving: 'bg-sky-500', next: 'bg-muted-foreground/50', wait: 'bg-muted-foreground/50', done: 'bg-emerald-500' };
export const WORD = { you: 'text-amber-600', held: 'text-red-600', moving: 'text-sky-600', next: 'text-muted-foreground', wait: 'text-muted-foreground', done: 'text-emerald-600' };
const stateWord = (s) => STATE_WORDS[s] ?? s ?? 'state not given';

/** A tick that moves when `value` changes after the first render, so a changed state word fades in place (N4). The shared
 *  change set only tracks a line's TEXT, and a card's state can change while its sentence stays the same. */
function useChangeTick(value) {
  const r = useRef({ value, tick: 0 });
  if (r.current.value !== value) r.current = { value, tick: r.current.tick + 1 };
  return r.current.tick;
}

function Shell({ card, box, faded, centred, onOpen, children, label }) {
  const stateTick = useChangeTick(card.state);
  const style = { width: box.w, height: box.h, transform: `translate(${box.x}px, ${box.y}px)`, opacity: faded ? 0.08 : 1, pointerEvents: faded ? 'none' : undefined };
  return (
    <div data-testid={'map-card-' + card.id} data-named={card.name} data-state={card.state} data-centred={centred ? 'true' : undefined}
      aria-hidden={faded ? 'true' : undefined} style={style}
      className="map-move absolute left-0 top-0 flex overflow-hidden rounded-md bg-muted/40 hover:bg-muted/60">
      <span aria-hidden="true" className={'w-[3px] shrink-0 ' + (BAR[card.state] ?? 'bg-muted-foreground/40')} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-3">
        <button type="button" onClick={onOpen} aria-label={label} tabIndex={faded ? -1 : 0} className="flex items-baseline justify-between gap-2 text-left">
          <span className="line-clamp-2 text-[15px] font-medium leading-tight text-foreground">{card.name}</span>
          <Rewrite changeId={stateTick} className={'shrink-0 text-[11px] ' + (WORD[card.state] ?? 'text-muted-foreground')}>{stateWord(card.state)}</Rewrite>
        </button>
        {children}
      </div>
    </div>
  );
}

export function EffortCard({ card, box, faded, centred, onOpen }) {
  const ctx = useEffortsContext();
  const e = card.effort;
  return (
    <Shell card={card} box={box} faded={faded} centred={centred} onOpen={onOpen}
      label={(centred ? 'Back to all efforts from ' : 'Open ') + e.name + ', ' + stateWord(e.state)}>
      <div className="line-clamp-3 text-[13px] leading-snug text-muted-foreground">
        <Rewrite changeId={changeIdOf(ctx, 'effort:' + e.id)}><SourceCite text={e.line?.text ?? e.name} cites={e.line?.cites ?? []} /></Rewrite>
      </div>
      {(e.missing ?? []).length > 0 && <p className="line-clamp-2 text-[11px] text-amber-600">Not read: {e.missing.join('; ')}</p>}
      <div className="map-vis mt-auto min-w-0"><EffortVisual vis={e.vis} /></div>
    </Shell>
  );
}

export function AskCard({ card, box, faded }) {
  const ctx = useEffortsContext();
  const a = card.ask;
  return (
    <Shell card={card} box={box} faded={faded} label={a.title + ': answer it in Waiting on you'}
      onOpen={() => document.querySelector('[data-testid="ask-' + CSS.escape(a.id) + '"] button')?.focus()}>
      <div className="line-clamp-3 text-[13px] leading-snug text-muted-foreground">
        <Rewrite changeId={changeIdOf(ctx, 'ask:' + a.id)}><SourceCite text={a.line?.text ?? a.title} cites={a.line?.cites ?? []} /></Rewrite>
      </div>
      {(a.options ?? []).length > 0 && <p className="mt-auto line-clamp-2 text-[12px] text-foreground">Your choice: {a.options.map((o) => o.label).join(', or ')}. Answer it above.</p>}
    </Shell>
  );
}

export function AlsoCard({ card, box, faded, onPick }) {
  return (
    <div data-testid={'map-card-' + card.id} data-named={card.folded.map((c) => c.name).join(', ')} data-state="wait"
      aria-hidden={faded ? 'true' : undefined}
      style={{ width: box.w, height: box.h, transform: `translate(${box.x}px, ${box.y}px)`, opacity: faded ? 0.08 : 1, pointerEvents: faded ? 'none' : undefined }}
      className="map-move absolute left-0 top-0 flex flex-col gap-1.5 overflow-hidden rounded-md bg-muted/25 p-3">
      <span className="text-[15px] font-medium leading-tight text-foreground">Also moving</span>
      <ul className="min-h-0 space-y-0.5 overflow-y-auto text-[12px]">
        {card.folded.map((c) => (
          <li key={c.id}>
            <button type="button" tabIndex={faded ? -1 : 0} onClick={() => onPick(c.id)} title={c.name}
              className="flex w-full min-w-0 items-baseline gap-1.5 text-left text-foreground hover:underline">
              <span className="truncate">{c.name}</span> <span className={'shrink-0 ' + (WORD[c.state] ?? 'text-muted-foreground')}>{stateWord(c.state)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
