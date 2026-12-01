/**
 * LookDetail.jsx — the hover tip and the opened panel of a block (COMP-PLAN-LOOK-1). The panel links the block to its
 * issue: the unit (Cadence room) and its roadmap entry, or says "unlinked" when no roadmap entry carries the id.
 */
import React, { useEffect, useRef } from 'react';
import { LOOK_STATES, hhmm } from '../lookData.js';
import { FOCUS } from './lookUi.jsx';

const STEP_STATE_NOTE = 'step state: unknown (live step states come later)';

function facts(item, offsetMin) {
  return [
    ['state', `${LOOK_STATES[item.state].label} on ${item.date}`],
    ['lane', `${item.lane} · lane state ${item.laneState ?? 'none recorded'}`],
    ['time', item.since == null ? 'no time recorded' : `${item.date === new Date(item.since + offsetMin * 60_000).toISOString().slice(0, 10) ? '' : 'last stamp '}${hhmm(item.since, offsetMin)}`],
  ];
}

export function LookTip({ tip, offsetMin }) {
  if (!tip) return null;
  const { item, rect } = tip;
  const left = Math.max(8, Math.min(rect.left, (globalThis.innerWidth ?? 1440) - 300));
  const top = rect.bottom + 6 > (globalThis.innerHeight ?? 800) - 120 ? rect.top - 116 : rect.bottom + 6;
  return (
    <div role="tooltip" data-testid="look-tip" className="fixed z-40 w-[290px] pointer-events-none rounded-md border border-border bg-popover text-popover-foreground shadow-lg p-2 text-[11px] space-y-0.5" style={{ left, top }}>
      <div className="font-semibold text-xs truncate">{item.name}</div>
      <div className="text-muted-foreground">{item.id}</div>
      {facts(item, offsetMin).map(([k, v]) => <div key={k}>{k}: {v}</div>)}
      <div className="text-muted-foreground">{STEP_STATE_NOTE}</div>
      {!item.linked && <div>unlinked</div>}
    </div>
  );
}

function Links({ item, onOpenUnit, onOpenRoadmap }) {
  const btn = `rounded-md border px-2 py-0.5 text-xs hover:bg-muted ${FOCUS}`;
  return (
    <div className="flex flex-wrap gap-2 items-center pt-1">
      {onOpenUnit
        ? <button type="button" className={btn} onClick={() => onOpenUnit({ id: item.id, lane: item.lane })}>Open unit</button>
        : <span className="text-muted-foreground">unit page not available here</span>}
      {item.linked
        ? <button type="button" className={btn} onClick={() => onOpenRoadmap?.(item.roadmap)}>Roadmap entry {item.roadmap}</button>
        : <span data-testid="look-unlinked">unlinked: no roadmap entry for {item.id}</span>}
    </div>
  );
}

export function LookPanel({ item, offsetMin, onClose, onOpenUnit, onOpenRoadmap }) {
  const closeRef = useRef(null);
  useEffect(() => { closeRef.current?.focus(); }, [item?.key]);
  if (!item) return null;
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
  return (
    <div role="dialog" aria-label={`Unit ${item.id}`} data-testid="look-panel" onKeyDown={onKey}
      className="absolute right-2 top-2 z-30 w-[340px] max-h-[calc(100%-16px)] overflow-auto rounded-lg border border-sky-500 bg-popover text-popover-foreground shadow-xl p-3 text-xs space-y-1.5">
      <button ref={closeRef} type="button" aria-label="Close" onClick={onClose} className={`absolute right-2 top-1.5 text-muted-foreground px-1 rounded ${FOCUS}`}>✕</button>
      <div className="font-bold text-sm pr-6">{item.name}</div>
      <div className="text-muted-foreground">{item.id}</div>
      <div><span style={{ color: LOOK_STATES[item.state].color }}>■</span> <b>{LOOK_STATES[item.state].label}</b></div>
      {facts(item, offsetMin).slice(1).map(([k, v]) => <div key={k}>{k}: {v}</div>)}
      <div>{STEP_STATE_NOTE}</div>
      <div>project: {item.project}</div>
      <div className="text-muted-foreground">
        stamps this day: {item.stamps.length ? item.stamps.map((s) => `${hhmm(s.at, offsetMin)} ${s.what}`).join(' · ') : 'none (still open today)'}
      </div>
      <Links item={item} onOpenUnit={onOpenUnit} onOpenRoadmap={onOpenRoadmap} />
    </div>
  );
}
