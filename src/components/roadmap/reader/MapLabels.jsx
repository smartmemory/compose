// Both plans share these four changes. A missing side has no status of its own.
import React from 'react';
import { Minus, Pencil, Plus, SquareDashed, Check, Circle, CircleDashed, CircleHelp, CirclePause, Ban, Clock3, TriangleAlert } from 'lucide-react';
import { done, graphStatus, saidOf } from './model.js';

const marks = { added: Plus, changed: Pencil, removed: Minus, absent: SquareDashed };
const shortChange = { added: 'Added', changed: 'Changed', removed: 'Removed', absent: 'Absent' };

function PlanMark({ kind }) {
  const Icon = marks[kind];
  return <Icon className="net-change-mark" aria-hidden="true" strokeWidth={2.75} />;
}

/** Use the very same shapes in the legend as on a zoomed-out comparison. */
export function PlanKey() {
  return (
    <span className="plan-key">
      {Object.keys(marks).map(kind => (
        <span key={kind} data-mark={kind}>
          <PlanMark kind={kind} />{kind === 'absent' ? 'Not in that plan' : shortChange[kind]}
        </span>
      ))}
    </span>
  );
}

// Keep a non-color cue when Fit leaves too little space for a status line.
// The complete words are also in the accessible name and the focus/touch preview.
function StatusMark({ row }) {
  const state = saidOf(row);
  const Icon = row.uncertain ? CircleHelp
    : row.cycle || row.release || state === 'BLOCKED' ? TriangleAlert
    : done(row) ? Check
    : ['IN_PROGRESS', 'PARTIAL'].includes(state) ? Clock3
    : ['PARKED', 'DEFERRED'].includes(state) ? CirclePause
    : ['KILLED', 'SUPERSEDED'].includes(state) ? Ban
    : state === 'PLANNED' ? Circle : CircleDashed;
  return <Icon className="net-status-mark" strokeWidth={2.5} aria-hidden="true" />;
}

// Full words, one short label or just the mark. The button and preview always name the side in full.
export function CompactNode({ row, small, showStatus, stacked }) {
  const { id, title, mark, markText, cycle } = row;
  const name = !small && <strong>{title || id}</strong>;
  const status = mark !== 'absent' && <StatusMark row={row} />;
  if (!showStatus) {
    return (
      <>
        {mark ? <span className="net-symbols"><PlanMark kind={mark} />{status}</span> : status}
        {name}
      </>
    );
  }
  const brief = mark && !stacked;
  return (
    <>
      {name}
      <small className="net-status" data-brief={brief || undefined} data-stacked={stacked || undefined}>
        {status}
        {brief ? <b>{shortChange[mark]}</b> : (
          <span>
            {mark && <b>{markText}</b>}
            {mark && mark !== 'absent' && <span className="net-divider"> · </span>}
            {cycle && 'Cycle · '}
            {mark !== 'absent' && graphStatus(row)}
          </span>
        )}
      </small>
    </>
  );
}
