/**
 * MapTab.jsx — COMP-TAB-MAP-1: the Map tab. Efforts as cards joined by what waits on what.
 *
 *   at rest   "Waiting on you" (shared, 0 steps), one card per effort coloured AND worded by state, the payload's labelled
 *             lines between cards (nothing hand-drawn, nothing inferred), "Also moving" past the cap, done since you
 *             looked, parked chips, a colour key in words
 *   step 1    a card moves to the centre and its pieces gather around it (the other cards fade)
 *   step 2    a piece opens its story in the panel on the right, with the lines the wave file draws to and from it
 *   step 3    the panel opens today's jobs, reviews and timeline      step 4  "Open it in the day chart"
 * Esc or a second click folds the deepest open layer (shared foldOne). Open state is local, so a poll never closes it.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import SourceCite from '../shared/SourceCite.jsx';
import { CLOSED, foldOne, STATE_WORDS, togglePiece } from '../shared/unfoldLayers.js';
import WaitingOnYou from '../shared/WaitingOnYou.jsx';
import { AlsoCard, AskCard, BAR, EffortCard } from './MapCard.jsx';
import MapEdges from './MapEdges.jsx';
import { MapPanel, MapPieces } from './MapFocus.jsx';
import { ALSO_ID, DEFAULT_WIDTH, focusLayout, foldCards, gridLayout, MAP_MAX_CARDS, mapCards, neighbourOrder, sortEdges } from './mapLayout.js';

// ---- 1. Helpers -----------------------------------------------------------------------------------------------------
const MAP_CSS = `
.map-move { transition: transform 280ms cubic-bezier(.2,.7,.2,1), opacity 200ms ease-out; will-change: transform; }
@media (prefers-reduced-motion: reduce) { .map-move { transition: none; } }
/* a long pip row must never push its words off the card (N2): words on top, the picture clipped below them */
.map-vis [data-testid="effort-visual"] { display: flex; flex-direction: column-reverse; align-items: flex-start; gap: 4px; max-width: 100%; }
.map-vis [data-testid="effort-visual"] > span[aria-hidden="true"] { max-width: 100%; overflow: hidden; }
`;
const KEY = ['you', 'held', 'moving', 'next', 'done'];

function useWidth(ref) {
  const [w, setW] = useState(DEFAULT_WIDTH);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => { const v = el.clientWidth; if (v > 0) setW(v); };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read); ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

function Footer({ data }) {
  const done = data.done ?? [];
  const parked = data.parked ?? [];
  return (
    <div className="space-y-1.5 text-[12px] text-muted-foreground" data-testid="map-footer">
      <p data-testid="map-done" data-named="done since you looked">
        <span className="text-foreground">Done since you looked: </span>
        {done.length ? done.map((d, i) => <span key={d.cite + i}>{i ? '; ' : ''}<SourceCite text={d.text} cites={d.cite ? [d.cite] : []} /></span>)
          : <span>{data.doneNote || 'nothing listed, and the feed gave no reason'}</span>}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5" data-testid="map-parked">
          <span className="text-foreground">Parked</span>
          {parked.length ? parked.map((p) => <span key={p.name} className="rounded-full bg-muted/50 px-2 py-0.5"><SourceCite text={p.name} cites={p.cite ? [p.cite] : []} /></span>)
            : <span>nothing is parked in the work map</span>}
        </div>
        <ul className="flex flex-wrap gap-3" aria-label="Colour key" data-testid="map-key">
          {KEY.map((k) => <li key={k} className="flex items-center gap-1"><span aria-hidden="true" className={'h-2 w-2 rounded-full ' + BAR[k]} />{STATE_WORDS[k]}</li>)}
        </ul>
      </div>
    </div>
  );
}

// ---- 2. The tab -----------------------------------------------------------------------------------------------------
export default function MapTab({ data, maxCards = MAP_MAX_CARDS }) {
  const canvasRef = useRef(null);
  const width = useWidth(canvasRef);
  const [focus, setFocus] = useState(null);
  const [s, setS] = useState(CLOSED);

  const model = useMemo(() => {
    const { shown, folded } = foldCards(mapCards(data), maxCards);
    const sorted = sortEdges(data.edges ?? [], shown, folded);
    return { shown: neighbourOrder(shown, sorted.between), folded, ...sorted };
  }, [data, maxCards]);

  const lostKey = model.lost.map((l) => (l.edge?.from ?? '?') + '>' + (l.edge?.to ?? '?')).join(',');
  useEffect(() => {
    if (model.lost.length) console.warn('[map] WARNING ' + model.lost.length + ' edge(s) not drawn, an end names no effort on the map or the edge has no label or source: ' + lostKey);
  }, [lostKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // A focused effort that left the payload folds the map back (never a blank centre).
  const all = [...model.shown.filter((c) => c.id !== ALSO_ID), ...model.folded];
  const subject = focus ? all.find((c) => c.id === focus && c.effort) ?? null : null;
  useEffect(() => { if (focus && !subject) { setFocus(null); setS(CLOSED); } }, [focus, subject]);

  const grid = gridLayout(model.shown, width);
  const pieces = subject?.effort.pieces ?? [];
  const fl = subject ? focusLayout(pieces, width) : null;
  const openPiece = subject ? pieces.find((p) => p.id === s.piece) ?? null : null;

  const boxOf = (c) => (subject && c.id === subject.id ? fl.centre : grid.positions.get(c.id));
  const cards = [...model.shown];
  if (subject && !grid.positions.has(subject.id)) cards.push(subject); // a folded effort, opened from "Also moving"
  const restBoxes = new Map(model.shown.map((c) => [c.id, grid.positions.get(c.id)]));

  const open = (id) => { setFocus(id); setS({ ...CLOSED, open: true }); };
  const back = () => { setFocus(null); setS(CLOSED); };
  const fold = () => { const n = foldOne(s); if (n === CLOSED || !n.open) back(); else setS(n); };

  useEffect(() => {
    if (!subject) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); fold(); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const pieceEdges = openPiece ? model.inside.filter((e) => e.card === subject.id && (e.from === openPiece.id || e.to === openPiece.id)) : [];
  const height = subject ? Math.max(fl.height, grid.height) : grid.height;

  return (
    <div className="space-y-4" data-testid="tab-map">
      <style>{MAP_CSS}</style>
      <WaitingOnYou waiting={data.waiting} />
      {subject && (
        <button type="button" onClick={back} data-testid="map-back" className="text-[12px] text-muted-foreground hover:text-foreground">
          ← All efforts <span className="text-muted-foreground/70">(Esc)</span>
        </button>
      )}
      <div className="flex items-start gap-4">
        <div ref={canvasRef} className="relative min-w-0 flex-1" style={{ height }} data-testid="map-canvas" data-layer={openPiece ? (s.today ? 3 : 2) : subject ? 1 : 0}>
          {model.shown.length === 0 && <p className="text-[13px] text-muted-foreground">No efforts are listed by the sources right now.</p>}
          {!subject && <MapEdges edges={model.between} boxes={restBoxes} width={grid.width} height={grid.height} />}
          {cards.map((c) => {
            const faded = !!subject && c.id !== subject.id;
            const box = boxOf(c);
            if (!box) return null;
            if (c.id === ALSO_ID) return <AlsoCard key={c.id} card={c} box={box} faded={faded} onPick={open} />;
            if (c.kind === 'ask' && c.ask) return <AskCard key={c.id} card={c} box={box} faded={faded} />;
            const centred = !!subject && c.id === subject.id;
            return <EffortCard key={c.id} card={c} box={box} faded={faded} centred={centred} onOpen={() => (centred ? back() : open(c.id))} />;
          })}
          {subject && pieces.length === 0 && (
            <p className="absolute left-0 right-0 text-center text-[12px] text-muted-foreground" style={{ top: fl.centre.y + fl.centre.h + 12 }}>No pieces are listed for {subject.name} in its source.</p>
          )}
          {subject && <MapPieces effort={subject.effort} slots={fl.slots} openPiece={s.piece} onPiece={(id) => setS((x) => togglePiece(x, id))} />}
          {subject && pieceEdges.length > 0 && <MapEdges edges={pieceEdges.map((e) => ({ ...e, cites: [e.cite] }))} boxes={fl.slots} obstacles={[fl.centre, ...fl.slots.values()]} width={fl.width} height={fl.height} testid="map-piece-edge" />}
        </div>
        {subject && openPiece && (
          <MapPanel effort={subject.effort} piece={openPiece} today={s.today}
            onToday={() => setS((x) => ({ ...x, today: !x.today }))} onClose={() => setS((x) => ({ ...x, piece: null, today: false }))} />
        )}
      </div>
      <Footer data={data} />
    </div>
  );
}
