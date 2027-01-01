/**
 * UnitRecordPanel.jsx — the one door to a unit's record (COMP-USABILITY-S1-UNIT-RECORD-FROM-MAP). Day's block panel
 * (LookDetail) and the roadmap Map both render this: one read of GET /api/units/<id>/record (useUnitRecord), drawn by
 * UnitRecordBody with the same field words everywhere, and one secondary row with the old destinations ("Show on Day",
 * the Cadence board, the unit folder on this Mac) and, for a unit a Stratum run builds, that run at its step. Nothing here writes.
 *
 * With `onClose` the panel draws its own header (the unit id and ✕) and closes on Escape: the Map's side panel. Without
 * it the caller frames it (Day's block panel already has a header and a ✕).
 */
import React from 'react';
import { usePanelDismiss } from '../cockpit/useDismissable.js';
import { useUnitRecord } from '../../lib/useUnitRecord.js';
import { UnitRecordBody } from '../cockpit/ops/looks/UnitRecord.jsx';
import { FOCUS } from '../cockpit/ops/looks/lookUi.jsx';
import EntityLink from './EntityLink.jsx';

// 1. Parts --------------------------------------------------------------------------------------------------------------

const BTN = `rounded-md border px-2 py-0.5 text-xs hover:bg-muted ${FOCUS}`;

/** The old destinations, kept one plainly named button away. A button is drawn only when its handler or path is given. */
function SecondaryRow({ id, lane, wave, filed, onShowDay, onOpenBoard, boardWhy, folderPath }) {
  const which = filed && onOpenBoard ? [...new Set(filed)] : null; // F-07: filed more than once, so a person says which one
  const step = wave?.run && wave.step ? `${wave.run}#${wave.step}` : null; // E-12: the Stratum step that builds this unit
  if (!step && !onShowDay && !onOpenBoard && !boardWhy && !folderPath) return null;
  return (
    <div className="flex flex-wrap gap-2 items-center pt-1 border-t border-border" data-testid="unit-record-secondary">
      {step && <EntityLink kind="step" id={step} label="Open its step in Stratum" className="text-xs" title={`step ${wave.step} of run ${wave.run}`} />}
      {onShowDay && <button type="button" className={BTN} data-testid="unit-record-show-day" onClick={() => onShowDay({ id, lane })}>Show on Day</button>}
      {which && <span className="text-[11px]" data-testid="unit-record-which">This work is filed {filed.length} times. Which one do you want to see on the Cadence board?</span>}
      {which?.map((one) => (
        <button key={one} type="button" className={BTN} data-testid="look-open-board" onClick={() => onOpenBoard({ id, lane: one })}>The one in {one}</button>
      ))}
      {onOpenBoard && !which && (
        <button type="button" className={BTN} data-testid="look-open-board" onClick={() => onOpenBoard({ id, lane })}>Show on the Cadence board</button>
      )}
      {boardWhy && <span className="text-[11px] text-muted-foreground" data-testid="unit-record-board-why">{boardWhy}</span>}
      {folderPath && (
        <span className="text-[11px] text-muted-foreground" data-testid="unit-record-folder">
          folder: <EntityLink kind="localfile" id={folderPath} label="open" className="text-[11px]" title={`opens ${folderPath} in Finder`} />
        </span>
      )}
    </div>
  );
}

// 2. The panel ----------------------------------------------------------------------------------------------------------

/**
 * `id` the unit; `initialFile` a record file to show at once (REPORT_FILE = the newest report); `fallback` drawn under a
 * refused read; `selectedLane` the lane of the block that was picked, when there is one; `onShowDay`, `onOpenBoard({id, lane})`, `folderPath` the secondary row; `onClose` = own header and ✕.
 * `boardNeedsLane`: the board can only focus a unit by its lane, so with no lane in the record the button is replaced by
 * the reason (Day decides from the belt itself and leaves this off). `boardWhyNot`: a caller's own reason for offering no button.
 * `subject`: what a click outside must leave unchanged to close the panel, the unit unless the caller tells more apart.
 */
export default function UnitRecordPanel({ id, offsetMin, fallback = null, initialFile = null, onShowDay = null, onOpenBoard = null, folderPath = null, onClose = null, boardNeedsLane = false, selectedLane = null, boardWhyNot = null, subject = id, className = '' }) {
  const rec = useUnitRecord(id, selectedLane);
  const lane = rec.record?.lane ?? null;
  const filed = rec.record?.filed ?? null;
  const noLane = boardNeedsLane && rec.status === 'ok' && !lane && !filed;
  const board = boardNeedsLane && rec.status !== 'ok' ? null : noLane ? null : onOpenBoard;
  const panel = usePanelDismiss(Boolean(onClose), onClose, { subject });
  const boardWhy = boardWhyNot ?? (noLane && onOpenBoard ? 'not on the Cadence board: no stamp row, so no lane to open it on' : null);
  const onKey = (e) => { if (onClose && e.key === 'Escape') { e.stopPropagation(); onClose(); } };
  // The body is keyed by unit and file, so switching unit or asking for the report opens fresh; the read above is not.
  const body = <UnitRecordBody key={`${id}:${String(initialFile)}`} id={id} rec={rec} offsetMin={offsetMin} fallback={fallback} initialFile={initialFile} />;
  if (!onClose) {
    return (
      <div className={`w-full space-y-1 ${className}`} data-testid="unit-record-panel" data-unit={id}>
        {body}
        <SecondaryRow id={id} lane={lane} wave={rec.record?.wave} filed={filed} onShowDay={onShowDay} onOpenBoard={board} boardWhy={boardWhy} folderPath={folderPath} />
      </div>
    );
  }
  return (
    <aside ref={panel} role="complementary" aria-label={`Record of ${id}`} data-testid="unit-record-panel" data-unit={id} onKeyDown={onKey}
      className={`flex flex-col min-h-0 text-xs bg-popover text-popover-foreground ${className}`}>
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border">
        <span className="font-mono font-semibold text-sm truncate" data-testid="unit-record-panel-id">{id}</span>
        <button type="button" aria-label="Close record" onClick={onClose} className={`text-muted-foreground px-1 rounded ${FOCUS}`}>✕</button>
      </div>
      <div className="flex-1 min-h-0 overflow-auto p-3 space-y-1.5">
        {body}
        <SecondaryRow id={id} lane={lane} wave={rec.record?.wave} filed={filed} onShowDay={onShowDay} onOpenBoard={board} boardWhy={boardWhy} folderPath={folderPath} />
      </div>
    </aside>
  );
}
