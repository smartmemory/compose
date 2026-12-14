/**
 * MapFocus.jsx — COMP-TAB-MAP-1 layers 1 to 4 on the map, built from the shared depth (unfoldLayers, StoryPanel,
 * TodayPanel; no layer is re-implemented here):
 *   1 the subject's pieces, gathered around it (MapPieces)      2 a piece's story, in the panel on the right (MapPanel)
 *   3 today's jobs, reviews and timeline, below the story       4 "Open it in the day chart" (TodayPanel's own button)
 */
import { changeIdOf, useEffortsContext } from '../shared/EffortsContext.js';
import Rewrite from '../shared/Rewrite.jsx';
import SourceCite from '../shared/SourceCite.jsx';
import StoryPanel from '../shared/StoryPanel.jsx';
import TodayPanel from '../shared/TodayPanel.jsx';
import { STATE_WORDS } from '../shared/unfoldLayers.js';
import { BAR, WORD } from './MapCard.jsx';

const stateWord = (s) => STATE_WORDS[s] ?? s ?? 'state not given';

export function MapPieces({ effort, slots, openPiece, onPiece }) {
  const ctx = useEffortsContext();
  const pieces = effort.pieces ?? [];
  if (!pieces.length) return null;
  return pieces.map((p) => {
    const box = slots.get(p.id);
    if (!box) return null;
    const open = openPiece === p.id;
    return (
      <button key={p.id} type="button" data-testid={'map-piece-' + p.id} data-named={p.name} aria-expanded={open} aria-label={p.name + ', ' + stateWord(p.state)}
        onClick={() => onPiece(p.id)} style={{ width: box.w, height: box.h, transform: `translate(${box.x}px, ${box.y}px)` }}
        className={'first-layer absolute left-0 top-0 flex overflow-hidden rounded-md text-left ' + (open ? 'bg-muted' : 'bg-muted/40 hover:bg-muted/60')}>
        <span aria-hidden="true" className={'w-[3px] shrink-0 ' + (BAR[p.state] ?? 'bg-muted-foreground/40')} />
        <span className="flex min-w-0 flex-1 flex-col gap-1 p-2">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate text-[13px] font-medium text-foreground">{p.name}</span>
            <span className={'shrink-0 text-[11px] ' + (WORD[p.state] ?? 'text-muted-foreground')}>{stateWord(p.state)}</span>
          </span>
          <Rewrite changeId={changeIdOf(ctx, 'piece:' + effort.id + '/' + p.id)} className="line-clamp-3 text-[12px] leading-snug text-muted-foreground">{p.line?.text ?? p.name}</Rewrite>
        </span>
      </button>
    );
  });
}

export function MapPanel({ effort, piece, today, onToday, onClose }) {
  const ctx = useEffortsContext();
  return (
    <aside data-testid="map-panel" aria-label={'Story of ' + piece.name} className="first-layer w-[380px] shrink-0 space-y-2 overflow-y-auto rounded-md bg-muted/30 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[15px] font-medium text-foreground">{piece.name}</h3>
        <button type="button" onClick={onClose} className="text-[11px] text-muted-foreground hover:text-foreground">Close</button>
      </div>
      <p className="text-[12px] text-muted-foreground">
        <span className={WORD[piece.state] ?? ''}>{stateWord(piece.state)}</span>, part of {effort.name}.{' '}
        <SourceCite text={piece.line?.text ?? piece.name} cites={piece.line?.cites ?? []} />
      </p>
      <StoryPanel piece={piece} version={ctx.version} />
      <button type="button" aria-expanded={today} onClick={onToday} className="rounded bg-muted px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/70">
        {today ? 'Hide today' : 'Today: jobs, reviews, timeline'}
      </button>
      {today && <div className="first-layer"><TodayPanel piece={piece} version={ctx.version} /></div>}
    </aside>
  );
}
