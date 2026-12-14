/** StoryPanel.jsx — COMP-EFFORTS-UNFOLD-1 layer 2: what a piece is for, what happened, what blocks it, who is on it. From the unit record. */
import SourceCite from './SourceCite.jsx';
import { useUnitRecord } from './useSourceReads.js';

const Row = ({ label, children }) => (
  <div className="flex gap-2 text-[12px] leading-snug"><dt className="w-28 shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 text-foreground">{children}</dd></div>
);

export default function StoryPanel({ piece, version = 0 }) {
  const unit = piece.today?.unit ?? null;
  const { loading, record, why } = useUnitRecord(unit, version);
  const blocks = record?.waitsOn ?? [];
  const lastEvent = record?.events?.[0];
  return (
    <dl className="space-y-1 rounded border border-border/60 bg-muted/20 p-2" data-testid="story-panel" aria-label={'Story of ' + piece.name}>
      <Row label="What it is for"><SourceCite text={record?.title || piece.name} cites={[]} /></Row>
      <Row label="Now"><SourceCite text={piece.line?.text ?? piece.name} cites={piece.line?.cites ?? []} /></Row>
      {unit == null && <Row label="Unit record">No unit is named for this piece, so there is no story beyond the line above.</Row>}
      {unit != null && loading && <Row label="Unit record">Reading {unit}…</Row>}
      {unit != null && !loading && !record && <Row label="Unit record">Could not read the record of {unit}: {why}.</Row>}
      {record && <>
        <Row label="What happened">{record.why?.text && record.why.text !== 'no reason recorded' ? record.why.text : lastEvent ? lastEvent.what : 'No event recorded for ' + unit + '.'}</Row>
        <Row label="What blocks it">{blocks.length ? blocks.map((b) => b.what).join('; ') : 'Nothing recorded as blocking.'}</Row>
        <Row label="Who is on it">{record.job?.session ? record.job.session + ' (job ' + record.job.label + ', ' + record.job.status + ')' : 'No job recorded.'}</Row>
      </>}
    </dl>
  );
}
