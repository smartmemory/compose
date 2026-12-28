import React from 'react';
import { requestRoomFocus } from '../cockpit/roomFocus.js';

// These are one-visit comparisons. Never write them to the URL or change a saved filter.
export function trendDate(at, from, to) {
  const instant = new Date(at).getTime();
  const start = Date.parse(from);
  const end = Date.parse(to);
  // Day spans yesterday evening through tomorrow morning. For a historical
  // window center the selection on the visible range, never the trailing margin.
  const bounded = Number.isFinite(start) && end > start;
  const date = new Date(bounded && !(instant >= start && instant < end) ? (start + end) / 2 : instant);
  return Number.isFinite(date.getTime()) ? [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'),
    String(date.getDate()).padStart(2,'0')].join('-') : null;
}

export function openTrend(navigate, lane, at, from, to) {
  if (!navigate) return;
  requestRoomFocus('process', { day: { lane, date: trendDate(at, from, to) } });
  navigate('process');
}

export function openMeterReading(navigate, card, meter) {
  if (!navigate) return;
  const seat = card.kind === 'seat';
  const source = seat ? meter.asOf : meter.fleetState?.data?.generated;
  const rows = card.rows.filter(r => (seat ? ['5h used','7d used'] : ['today','last hour']).includes(r.label));
  if (seat) {
    const reset = meter.seats?.find(s => s.id === card.id)?.five_h?.resets_at;
    if (Number.isFinite(Date.parse(reset))) rows.push({ label: 'Reset time', value: new Date(reset).toLocaleString() });
  }
  requestRoomFocus(card.link.to, { day: { title: card.title, id: card.id, source, rows,
    stale: seat ? !!meter.seatsError : !!meter.fleetState?.error } });
  navigate(card.link.to);
}

function Reading({ title, clear, children }) {
  return <aside aria-label="From Day" className="shrink-0 min-w-0 space-y-1 rounded-lg border border-border bg-card p-3 text-xs [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>From Day · {title}</strong>
      <button className="text-primary underline" type="button" onClick={clear}>Clear comparison</button>
    </div>
    {children}
  </aside>;
}

export function MeterReading({ reading, clear }) {
  if (!reading) return null;
  const { title, id, source, rows, stale } = reading;
  return <Reading title={id && title !== id ? title+' ('+id+')' : title} clear={clear}>
    <p>{stale && 'Last known · '}{Number.isFinite(Date.parse(source))
      ? <time dateTime={source}>{new Date(source).toLocaleString()}</time> : 'Source time unknown'} · Meter snapshot</p>
    <dl className="flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
      {rows.map(({ label, value }) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>)}
    </dl>
  </Reading>;
}

/** The measures of one daily record of a lane: key, name, unit. */
export const measures = [['waiting_share','Waiting','%'],['first_pass_clean','First pass','%'],
  ['review_rounds','Review rounds',''],['gate_minutes','Gate',' min'],['standard','Standard process','%']];

export function TrendReading({ reading, selected, history, trends = true, clear }) {
  if (!reading) return null;
  const { lane, date } = reading;
  const matches = date && selected === lane ? history.filter(r => r.date === date) : [];
  const record = matches.length === 1 && matches[0];
  return <Reading title={lane} clear={clear}>
    <p>{date ? 'Daily record for '+date : 'Day unknown'}{trends && ' · Trends below use the full available history.'}</p>
    {selected !== lane ? <p>Lane unavailable in this selection. Check the work area filter.</p>
      : !record ? <p>{matches.length ? 'More than one daily record. Comparison unavailable.' : 'No matching daily record.'}</p>
      : <dl className="flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
        {measures.map(([key,label,unit]) => <div key={key}><dt className="text-muted-foreground">{label}</dt>
          <dd>{Number.isFinite(record[key]) ? record[key]+unit : 'Unknown'}</dd></div>)}
      </dl>}
  </Reading>;
}
