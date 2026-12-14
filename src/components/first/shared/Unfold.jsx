/**
 * Unfold.jsx — COMP-EFFORTS-UNFOLD-1: ONE effort and its four layers (the depth lives in unfoldLayers.js; no tab re-implements it).
 *   layer 1 pieces (the effort row opens)  2 a piece's story  3 today's jobs, reviews, timeline  4 "open it in the day chart"
 * Each layer opens in place with a short fade; Esc or a second click folds the deepest open one. Open state is local, so it
 * survives a poll (the parent keys this by effort id and a poll never remounts it).
 */
import { useState } from 'react';
import { changeIdOf, useEffortsContext } from './EffortsContext.js';
import EffortVisual from './EffortVisual.jsx';
import Rewrite from './Rewrite.jsx';
import SourceCite from './SourceCite.jsx';
import StoryPanel from './StoryPanel.jsx';
import TodayPanel from './TodayPanel.jsx';
import { CLOSED, foldOne, STATE_WORDS, togglePiece } from './unfoldLayers.js';

const TONE = { you: 'bg-amber-500', held: 'bg-red-500', moving: 'bg-sky-500', next: 'bg-muted-foreground/40', wait: 'bg-muted-foreground/40', done: 'bg-emerald-500' };

export default function Unfold({ effort }) {
  const ctx = useEffortsContext();
  const [s, setS] = useState(CLOSED);
  const pieces = effort.pieces ?? [];
  const open = pieces.find((p) => p.id === s.piece) ?? null;
  const onKeyDown = (e) => {
    if (e.key !== 'Escape') return;
    const next = foldOne(s);
    if (next !== s) { e.stopPropagation(); setS(next); }
  };
  return (
    <article data-testid={'effort-' + effort.id} onKeyDown={onKeyDown} className="py-1">
      <button type="button" aria-expanded={s.open} aria-label={(s.open ? 'Fold ' : 'Unfold ') + effort.name}
        onClick={() => setS((p) => (p.open ? CLOSED : { ...p, open: true }))}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-0.5 text-left">
        <span className={'h-2 w-2 shrink-0 rounded-full ' + (TONE[effort.state] ?? 'bg-muted-foreground/40')} aria-hidden="true" />
        <span className="text-[14px] font-medium text-foreground">{effort.name}</span>
        <span className="text-[11px] text-muted-foreground">{STATE_WORDS[effort.state] ?? effort.state}</span>
        <EffortVisual vis={effort.vis} />
      </button>
      <div className="pl-5 text-[12px] text-muted-foreground">
        <Rewrite changeId={changeIdOf(ctx, 'effort:' + effort.id)}><SourceCite text={effort.line?.text ?? effort.name} cites={effort.line?.cites ?? []} /></Rewrite>
        {(effort.missing ?? []).length > 0 && <span className="ml-2 text-amber-600">Not read: {effort.missing.join(', ')}</span>}
      </div>
      {s.open && (
        <ul className="first-layer mt-1 space-y-0.5 pl-5" data-testid={'pieces-' + effort.id}>
          {pieces.length === 0 && <li className="text-[12px] text-muted-foreground">No pieces are listed for this effort in its source.</li>}
          {pieces.map((p) => (
            <li key={p.id}>
              <button type="button" aria-expanded={s.piece === p.id} aria-label={p.name} onClick={() => setS((x) => togglePiece(x, p.id))}
                className="flex w-full items-baseline gap-2 text-left text-[12px]">
                <span className={'h-1.5 w-1.5 shrink-0 translate-y-[-1px] rounded-full ' + (TONE[p.state] ?? 'bg-muted-foreground/40')} aria-hidden="true" />
                <span className="text-foreground">{p.name}</span>
                <span className="text-muted-foreground">{STATE_WORDS[p.state] ?? p.state}</span>
                <Rewrite changeId={changeIdOf(ctx, 'piece:' + effort.id + '/' + p.id)} className="min-w-0 truncate text-muted-foreground">{p.line?.text}</Rewrite>
              </button>
              {s.piece === p.id && open && (
                <div className="first-layer mt-1 space-y-1 pl-3" data-testid={'story-' + p.id}>
                  <StoryPanel piece={open} version={ctx.version} />
                  <button type="button" aria-expanded={s.today} onClick={() => setS((x) => ({ ...x, today: !x.today }))}
                    className="rounded border border-border px-2 py-0.5 text-[11px] hover:bg-muted">{s.today ? 'Hide today' : 'Today: jobs, reviews, timeline'}</button>
                  {s.today && <div className="first-layer"><TodayPanel piece={open} version={ctx.version} /></div>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
