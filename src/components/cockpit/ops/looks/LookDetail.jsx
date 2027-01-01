/**
 * LookDetail.jsx — the hover tip and the opened panel of a block (COMP-PLAN-LOOK-1). The panel links the block to its
 * issue. Fix r1: "Open unit" is offered only when the Cadence board shows exactly that lane's row (useLookSources.beltTarget);
 * otherwise the panel itself is the unit's record (lane state, every stamp, unit folder) and says why the board cannot open
 * it. The roadmap part names the record that carries the unit (feature or task, its status, where it is written; "Roadmap
 * entry <code>" selects the tracker item when there is one, else opens the roadmap file the record is written in), says
 * "unlinked" only when the lookup was read and names nothing, and "not checked" when the lookup could not be read.
 */
import React, { useEffect, useRef } from 'react';
import { usePanelDismiss } from '../../useDismissable.js';
import EntityLink from '../../../shared/EntityLink.jsx';
import { LOOK_STATES, hhmm, dayKey, stateText } from '../lookData.js';
import { FOCUS } from './lookUi.jsx';
import { beltTarget } from './useLookSources.js';
import UnitRecordPanel from '../../../shared/UnitRecordPanel.jsx';

// 1. Facts --------------------------------------------------------------------------------------------------------------

/**
 * The step state line, from the block's own `stepState` (the seam for COMP-PLAN-STEP-STATE-1), or null when none is known.
 * COMP-UNIT-RECORD-PANEL-1: the "unknown (live step states come later)" placeholder is gone; the panel's record says the
 * step and when it began from the stamps instead.
 */
export function stepStateText(item) {
  const v = item.stepState ?? 'unknown';
  return v === 'unknown' ? null : `step state: ${v}`;
}

const dateTime = (t, off) => `${dayKey(t, off)} ${hhmm(t, off)}`;

function timeFact(item, off) {
  if (item.since != null) return hhmm(item.since, off);
  if (item.lastStamp) return `no stamp this day; last stamp ${item.lastStamp.what} ${dateTime(item.lastStamp.at, off)}`;
  return 'no time recorded';
}

function facts(item, off) {
  return [
    ['state', `${stateText(item)} on ${item.date}`],
    ['lane', `${item.lane} · lane state ${item.laneState ?? 'none recorded'}`],
    ['time', timeFact(item, off)],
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
      {stepStateText(item) && <div className="text-muted-foreground">{stepStateText(item)}</div>}
      {item.linkState === 'unlinked' && <div>unlinked</div>}
      {item.linkState === 'unknown' && <div>roadmap not checked</div>}
      {item.linkState === 'ambiguous' && <div>roadmap ambiguous</div>}
    </div>
  );
}

// 2. The two links ------------------------------------------------------------------------------------------------------

const BTN = `rounded-md border px-2 py-0.5 text-xs hover:bg-muted ${FOCUS}`;

/** The index facts the Day view already holds: shown when the record route cannot be read (COMP-PLAN-LOOK-1 fix r1). */
function IndexRecord({ item, offsetMin }) {
  const f = item.folder;
  return (
    <div className="w-full rounded border border-dashed border-border p-1.5 space-y-0.5" data-testid="look-unit-record">
      <div className="text-muted-foreground">from the unit index:</div>
      <div>lane {item.lane} · lane state {item.laneState ?? 'none recorded'}</div>
      <div>stamps: {item.allStamps?.length ? item.allStamps.map((s) => `${s.what} ${dateTime(s.at, offsetMin)}`).join(' · ') : 'none'}</div>
      {f
        ? <div data-testid="look-unit-folder">unit folder: {f.path}</div>
        : <div className="text-muted-foreground">no unit folder found for {item.id}</div>}
    </div>
  );
}

/**
 * The unit (COMP-UNIT-RECORD-PANEL-1): its record right here (shared/UnitRecordPanel.jsx since COMP-USABILITY-S1-UNIT-RECORD-FROM-MAP), from GET /api/units/<id>/record, so "Open unit" no longer
 * leaves the page. The Cadence board stays one plainly named link away when it shows this lane's row.
 */
function UnitPart({ item, belt, offsetMin, onOpenUnit }) {
  const target = beltTarget(belt, item.lane, item.id);
  // COMP-USABILITY-S1-UNIT-RECORD-FROM-MAP: the same panel the roadmap Map opens; Day frames it, so no header of its own.
  const onOpenBoard = target.open && onOpenUnit ? () => onOpenUnit({ id: item.id, lane: item.lane }) : null;
  return <UnitRecordPanel id={item.id} selectedLane={item.lane} offsetMin={offsetMin} fallback={<IndexRecord item={item} offsetMin={offsetMin} />} onOpenBoard={onOpenBoard} boardWhyNot={target.open ? null : target.why} />;
}

function RoadmapPart({ item, onOpenRoadmap }) {
  if (item.linkState === 'unknown') return <span data-testid="look-roadmap-unknown">roadmap not checked: the roadmap lookup could not be read</span>;
  if (item.linkState === 'ambiguous') {
    const c = item.link.ambiguous;
    return (
      <div className="w-full space-y-0.5" data-testid="look-roadmap-ambiguous">
        <div>ambiguous: {c.length} roadmap records name {item.link.id}{item.link.via?.startsWith('declared') ? ` (${item.link.via} on the stamp row)` : ''}</div>
        {c.map((r) => <div key={`${r.level}:${r.id}:${r.source}`} className="text-muted-foreground">{r.level} {r.id} of feature {r.feature}{r.source ? ` · ${r.source}` : ''}</div>)}
      </div>
    );
  }
  if (!item.linked) {
    const d = item.declared;
    const said = d ? [d.roadmapId && `roadmap_id ${d.roadmapId}`, d.features?.length && `feature ${d.features.join(', ')}`].filter(Boolean).join(' and ') : '';
    return <span data-testid="look-unlinked">unlinked: no roadmap entry for {item.id}{said ? ` (the stamp row declares ${said}, not in the roadmap records)` : ''}</span>;
  }
  const l = item.link;
  const where = l.level === 'task' ? `task ${l.id} of feature ${l.feature}` : `feature ${l.feature}`;
  return (
    <div className="w-full space-y-0.5" data-testid="look-roadmap-record">
      <div>roadmap: {where}{l.status ? ` · ${l.status}` : ''}{l.block ? ` · block ${l.blockTitle ?? l.block}` : ''}{l.via === 'vision' ? ' · tracker item' : ''}</div>
      {l.via?.startsWith('declared') && <div className="text-muted-foreground" data-testid="look-roadmap-declared">declared on the stamp row ({l.via.replace('declared ', '')})</div>}
      {(l.featureTitle || l.title) && <div className="text-muted-foreground truncate" title={l.featureTitle || l.title}>{l.featureTitle || l.title}</div>}
      <div className="flex flex-wrap gap-2 items-center">
        {l.vision
          ? <button type="button" className={BTN} onClick={() => onOpenRoadmap?.(l.feature)}>Roadmap entry {l.feature}</button>
          : l.source_path && <EntityLink kind="localfile" id={l.source_path} label={`Roadmap entry ${l.feature}`} className="text-[11px]" title={`opens ${l.source} on this Mac`} />}
        {l.source && <span className="text-muted-foreground">{l.source}</span>}
        {l.vision && l.source_path && <EntityLink kind="localfile" id={l.source_path} label="open source" className="text-[11px]" />}
      </div>
    </div>
  );
}

// 3. The panel ----------------------------------------------------------------------------------------------------------

export function LookPanel({ item, unavailable, data, belt, onClose, onOpenUnit, onOpenRoadmap }) {
  const closeRef = useRef(null);
  const panel = usePanelDismiss(Boolean(item), onClose, { subject: item?.key });
  useEffect(() => { closeRef.current?.focus(); }, [item?.key]);
  if (!item) return null;
  const off = data?.offsetMin ?? 0;
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
  return (
    <div ref={panel} role="dialog" aria-label={`Unit ${item.id}`} data-testid="look-panel" data-key={item.key} onKeyDown={onKey}
      className="absolute right-2 top-2 z-30 [overflow-wrap:anywhere] w-[420px] max-w-[calc(100%-16px)] max-h-[calc(100%-16px)] overflow-auto rounded-lg border border-sky-500 bg-popover text-popover-foreground shadow-xl p-3 text-xs space-y-1.5">
      <button ref={closeRef} type="button" aria-label="Close" onClick={onClose} className={`absolute right-2 top-1.5 text-muted-foreground px-1 rounded ${FOCUS}`}>✕</button>
      {unavailable ? <p role="status" className="pr-6">{item.id} is no longer in the current reading.</p> : <>
      <div className="font-bold text-sm pr-6">{item.name}</div>
      <div className="text-muted-foreground">{item.id}</div>
      {facts(item, off).map(([k, v]) => (
        <div key={k}>{k === 'state' && <span style={{ color: LOOK_STATES[item.state].color }}>■ </span>}{k}: {v}</div>
      ))}
      {stepStateText(item) && <div data-testid="look-step-state">{stepStateText(item)}</div>}
      <div data-testid="look-panel-project">project: {item.project == null ? 'not checked (project list unavailable)' : `${item.project}${item.module ? ` / ${item.module}` : ''}`}</div>
      <div className="text-muted-foreground">
        stamps this day: {item.stamps.length ? item.stamps.map((s) => `${hhmm(s.at, off)} ${s.what}`).join(' · ') : 'none (still open today)'}
      </div>
      <div className="flex flex-wrap gap-2 items-start pt-1">
        <UnitPart item={item} belt={belt} offsetMin={off} onOpenUnit={onOpenUnit} />
        <RoadmapPart item={item} onOpenRoadmap={onOpenRoadmap} />
      </div>
      </>}
    </div>
  );
}
