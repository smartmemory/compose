/** TodayPanel.jsx — COMP-EFFORTS-UNFOLD-1 layer 3 and the jump of layer 4: jobs, reviews and the one-piece timeline, from the same record. */
import { useEffortsContext } from './EffortsContext.js';
import { useUnitRecord } from './useSourceReads.js';

const at = (t) => { try { return new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

export default function TodayPanel({ piece, version = 0 }) {
  const { openRoom } = useEffortsContext();
  const unit = piece.today?.unit ?? null;
  const { loading, record, why } = useUnitRecord(unit, version);
  const v = record?.verdicts;
  return (
    <div className="space-y-2 rounded border border-border/60 p-2 text-[12px]" data-testid="today-panel" aria-label={'Today for ' + piece.name}>
      {unit == null && <p className="text-muted-foreground">No unit is named for this piece, so no jobs, reviews or timeline are recorded.</p>}
      {unit != null && loading && <p className="text-muted-foreground">Reading {unit}…</p>}
      {unit != null && !loading && !record && <p className="text-muted-foreground">Could not read the record of {unit}: {why}.</p>}
      {record && <>
        <section><h4 className="text-[11px] uppercase tracking-wide text-muted-foreground">Jobs</h4>
          <p>{record.job ? record.job.label + ' is ' + record.job.status + (record.jobCount > 1 ? ' (' + record.jobCount + ' jobs in all)' : '') : 'No job recorded for ' + unit + '.'}</p></section>
        <section><h4 className="text-[11px] uppercase tracking-wide text-muted-foreground">Reviews</h4>
          <p>{v?.review?.line ? v.review.line + ' (' + v.review.file + ')' : v?.review?.count ? v.review.count + ' review file(s), none with a VERDICT line yet' : 'No review recorded yet.'}</p>
          {v?.report?.line && <p className="text-muted-foreground">Report: {v.report.line}</p>}</section>
        <section><h4 className="text-[11px] uppercase tracking-wide text-muted-foreground">Timeline</h4>
          {(record.events ?? []).length ? <ol className="space-y-0.5">{record.events.map((e, i) => <li key={i}><span className="text-muted-foreground">{at(e.t)}</span> {e.what}</li>)}</ol> : <p>No events recorded.</p>}</section>
      </>}
      <button type="button" className="rounded border border-border px-2 py-0.5 text-[11px] hover:bg-muted disabled:opacity-50" disabled={!openRoom || unit == null}
        onClick={() => openRoom('day', { kind: 'unit', id: unit })}>Open it in the day chart</button>
    </div>
  );
}
