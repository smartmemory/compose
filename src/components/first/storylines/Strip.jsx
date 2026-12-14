/**
 * Strip.jsx — COMP-TAB-STORYLINES-1: one effort as a strip. State, a small picture and its words at the left; its moments
 * running right (newest largest, older ones faint, a dashed "next" at the end); it opens into pieces, a piece into its story,
 * the story into today's detail and the day chart. The depth is the shared one (unfoldLayers.js); only the arrangement is here.
 */
import { useEffect, useRef, useState } from 'react';
import { changeIdOf, useEffortsContext } from '../shared/EffortsContext.js';
import EffortVisual from '../shared/EffortVisual.jsx';
import Rewrite from '../shared/Rewrite.jsx';
import SourceCite from '../shared/SourceCite.jsx';
import StoryPanel from '../shared/StoryPanel.jsx';
import TodayPanel from '../shared/TodayPanel.jsx';
import { CLOSED, foldOne, STATE_WORDS, togglePiece } from '../shared/unfoldLayers.js';
import { momentsOf, opacityFor, pieceOfBeat, pieceTime, timeWords } from './storylinesRules.js';

const TONE = { you: 'bg-amber-500', held: 'bg-red-500', moving: 'bg-sky-500', next: 'bg-muted-foreground/40', wait: 'bg-muted-foreground/40', done: 'bg-emerald-500' };
const MARK = { done: 'bg-emerald-500', moving: 'bg-sky-500', held: 'bg-red-500', you: 'bg-amber-500' };

/** Cites of the moments already drawn: a moment whose cite is new on a later render slides in (N4). */
function useFreshCites(items) {
  const seen = useRef(null);
  const now = new Set(items.map((i) => i.cite).filter(Boolean));
  const fresh = seen.current ? new Set([...now].filter((c) => !seen.current.has(c))) : new Set();
  useEffect(() => { seen.current = now; });
  return fresh;
}

function Beat({ m, latest, age, fresh, onOpen }) {
  const body = (
    <>
      <span aria-hidden="true" className={'sl-mark ' + (MARK[m.kind] ?? 'bg-muted-foreground/40')} />
      <span className="block text-[11px] text-muted-foreground" data-testid="beat-time">{timeWords(m.at)}</span>
      <span className="sl-cap text-foreground" title={m.full}><SourceCite text={m.text} cites={m.cite ? [m.cite] : []} /></span>
    </>
  );
  return (
    <div role="listitem" data-testid="beat" data-latest={latest ? 'true' : undefined} data-kind={m.kind}
      className={'sl-beat' + (latest ? ' sl-latest' : '') + (fresh ? ' sl-enter' : '')} style={{ opacity: opacityFor(age) }}
      onClick={(e) => { if (!e.target.closest('[data-testid="source-cite"]')) onOpen(m); }}>
      {body}
    </div>
  );
}

function PieceRow({ piece, beats, isOpen, onToggle, changeId, today, onToday, version }) {
  const t = pieceTime(piece, beats);
  return (
    <li className="py-1" data-testid={'piece-' + piece.id}>
      <div className="flex flex-wrap items-center gap-x-3">
        <button type="button" aria-expanded={isOpen} onClick={onToggle} className="flex items-center gap-2 text-left text-[13px] font-medium text-foreground hover:underline">
          <span aria-hidden="true" className={'h-1.5 w-1.5 rounded-full ' + (TONE[piece.state] ?? 'bg-muted-foreground/40')} />{piece.name}
        </button>
        <span className="text-[11px] text-muted-foreground">{STATE_WORDS[piece.state] ?? piece.state}</span>
        {t !== undefined && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground" data-testid="piece-time">{timeWords(t)}</span>}
        <Rewrite changeId={changeId} className="min-w-0 text-[12px] text-muted-foreground"><SourceCite text={piece.line?.text ?? piece.name} cites={piece.line?.cites ?? []} /></Rewrite>
      </div>
      {isOpen && (
        <div className="first-layer mt-1 space-y-1 pl-4">
          <StoryPanel piece={piece} version={version} />
          <button type="button" aria-expanded={today} onClick={onToday} className="rounded border border-border px-2 py-0.5 text-[11px] hover:bg-muted">Today: jobs, reviews, timeline</button>
          {today && <div className="first-layer"><TodayPanel piece={piece} version={version} /></div>}
        </div>
      )}
    </li>
  );
}

export default function Strip({ effort }) {
  const ctx = useEffortsContext();
  const [s, setS] = useState(CLOSED);
  const { quiet, items } = momentsOf(effort);
  const fresh = useFreshCites(items);
  const pieces = effort.pieces ?? [];
  const beats = effort.beats ?? [];
  const onKeyDown = (e) => {
    if (e.key !== 'Escape') return;
    const next = foldOne(s);
    if (next !== s) { e.stopPropagation(); setS(next); }
  };
  const toggle = () => setS((p) => (p.open ? CLOSED : { ...p, open: true }));
  const openBeat = (m) => {
    const pid = m.raw ? pieceOfBeat(m.raw, pieces) : null;
    setS((p) => (pid == null ? (p.open ? CLOSED : { ...p, open: true }) : { open: true, piece: pid, today: false }));
  };
  const last = items.length - 1;
  return (
    <article data-testid={'effort-' + effort.id} data-state={effort.state} onKeyDown={onKeyDown} className="border-t border-border/50 py-2">
      <div className="grid grid-cols-[minmax(0,17rem)_minmax(0,1fr)] items-center gap-x-6 gap-y-1">
        <div className="min-w-0">
          <button type="button" aria-expanded={s.open} aria-label={(s.open ? 'Fold ' : 'Unfold ') + effort.name} onClick={toggle} title={effort.name} className="flex items-start gap-2 text-left text-[15px] font-semibold leading-tight tracking-tight text-foreground hover:text-sky-600">
            <span aria-hidden="true" className={'mt-1.5 h-2 w-2 shrink-0 rounded-full ' + (TONE[effort.state] ?? 'bg-muted-foreground/40')} /><span className="sl-clamp2">{effort.name}</span>
          </button>
          <div className="sl-vis mt-0.5 text-[11px] text-muted-foreground">
            <span>{STATE_WORDS[effort.state] ?? effort.state}</span>
            <EffortVisual vis={effort.vis} />
          </div>
          {(effort.missing ?? []).length > 0 && <div className="text-[11px] text-amber-600">Not read: {effort.missing.join(', ')}</div>}
        </div>
        <div className="sl-track py-1" role="list" aria-label={'Moments of ' + effort.name} data-testid={'track-' + effort.id}>
          {quiet && <span className="mr-2 shrink-0 text-[11px] text-muted-foreground">quiet, last moment</span>}
          {items.map((m, i) => <Beat key={m.cite ?? 'q' + i} m={m} latest={i === last} age={last - i} fresh={fresh.has(m.cite)} onOpen={openBeat} />)}
          {effort.next && (
            <div role="listitem" data-testid="beat-next" className="sl-beat sl-ghost">
              <span className="block text-[11px] text-muted-foreground">next</span>
              <span className="sl-cap text-muted-foreground" title={effort.next}>{effort.next}</span>
            </div>
          )}
        </div>
      </div>
      <div className="sl-clamp1 pl-4 pt-0.5 text-[12px] text-muted-foreground" title={effort.line?.text ?? effort.name}>
        <Rewrite changeId={changeIdOf(ctx, 'effort:' + effort.id)}><SourceCite text={effort.line?.text ?? effort.name} cites={effort.line?.cites ?? []} /></Rewrite>
      </div>
      {s.open && (
        <ul className="first-layer mt-1 pl-4" data-testid={'pieces-' + effort.id}>
          {pieces.length === 0 && <li className="text-[12px] text-muted-foreground">No pieces are listed for this effort in its source.</li>}
          {pieces.map((p) => (
            <PieceRow key={p.id} piece={p} beats={beats} version={ctx.version} isOpen={s.piece === p.id} today={s.piece === p.id && s.today}
              changeId={changeIdOf(ctx, 'piece:' + effort.id + '/' + p.id)}
              onToggle={() => setS((x) => togglePiece(x, p.id))} onToday={() => setS((x) => ({ ...x, today: !x.today }))} />
          ))}
        </ul>
      )}
    </article>
  );
}
