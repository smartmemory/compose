import React from 'react';
import { gateLabel, LIFECYCLE_PHASE_LABELS } from '../../components/vision/constants.js';

/** Names what waits by the words the desktop uses (gateLabel). The ids of the gate, its run and its step are not shown. */
export default function GateCard({ gate, item, onOpen }) {
  const id = gate.id;
  const summary = gate.summary || gate.comment || '';
  const phase = gate.toPhase || gate.fromPhase || '';

  return (
    <div
      className="m-gate-card"
      data-testid={`mobile-gate-card-${id}`}
      role="button"
      tabIndex={0}
      onClick={() => onOpen?.(gate)}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen?.(gate); }}
    >
      <div className="m-gate-card-row">
        <div className="m-gate-card-title">{gateLabel(gate, item)}</div>
        {phase && <span className="m-status-pill" data-status="in_progress">{LIFECYCLE_PHASE_LABELS[phase] ?? phase}</span>}
      </div>
      {summary && <div className="m-gate-card-summary">{summary}</div>}
    </div>
  );
}
