import ExpandVisual from '../components/ExpandVisual.jsx';
// COMP-OVERVIEW-1 (plan section 2): what the retired Storylines and unfold layers gave an effort and a step, kept in the
// Overview's drawer: the effort's history (its recorded moments, each with a time and its source) with a route to the Day
// chart, and a step's jump to the day chart focused on its unit (the unfold's fourth layer, through the shell's openRoom).
import React from 'react';
import SourceCite from '../components/first/shared/SourceCite.jsx';
import { useEffortsContext } from '../components/first/shared/EffortsContext.js';

// ---- 1. Helpers -----------------------------------------------------------------------------------------------------
const when = (iso) => {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return 'time not recorded';
  return new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
};
/** Newest first; a moment with no readable time goes last, never dropped. */
export const historyOf = (beats) =>
  [...(beats ?? [])].sort((a, b) => (Date.parse(b.at ?? '') || 0) - (Date.parse(a.at ?? '') || 0));

// ---- 2. Effort history ----------------------------------------------------------------------------------------------
export function EffortHistory({ e, onNavigate }) {
  const { openRoom } = useEffortsContext();
  const unit = /^unit:(.+)$/.exec(e.id ?? '')?.[1]; // an effort that is one unit keeps it in Day; any other names none
  const moments = historyOf(e.beats);
  return (
    <section data-visual="panel" className="ov-history" data-testid="overview-effort-history" aria-label={'History of ' + e.name}>
      <h3>History</h3>
      <ExpandVisual name="History" />
      {!moments.length && <p className="muted">No moments are recorded for this effort yet.</p>}
      {!!moments.length && <p className="muted">Recent ledger entries · times refer to the source entries.</p>}
      {!!moments.length && (
        <ol>
          {moments.map((b, i) => (
            <li key={(b.cite ?? '') + i} data-testid="overview-history-moment">
              <time dateTime={Number.isFinite(Date.parse(b.at)) ? b.at : undefined}>{when(b.at)}</time>{' '}
              <span className="ov-plain">
                <SourceCite text={b.text} cites={b.cite ? [b.cite] : []} />
              </span>
            </li>
          ))}
        </ol>
      )}
      {e.next && <p className="muted">Next: {e.next}</p>}
      <button className="ghost" disabled={!onNavigate && !(unit && openRoom)}
        onClick={() => (unit && openRoom ? openRoom('day', { kind: 'unit', id: unit, at: null }) : onNavigate?.('day'))} data-testid="overview-day-history">
        Day history
      </button>
    </section>
  );
}

// ---- 3. Step day-chart jump -----------------------------------------------------------------------------------------
export function StepDayLink({ p }) {
  const { openRoom } = useEffortsContext();
  if (!p.unit) return <p className="muted">No unit is named for this step, so the day chart has nothing to show.</p>;
  return (
    <button
      className="ghost"
      disabled={!openRoom}
      onClick={() => openRoom('day', { kind: 'unit', id: p.unit, at: p.recorded?.at ?? null })}
      data-testid="overview-step-day"
    >
      Open it in the day chart
    </button>
  );
}
