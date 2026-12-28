import React, { useEffect, useState } from 'react';
import { formatCost } from '../../lib/format-cost.js';

const sourceName = { reported: 'Reported', estimated: 'Estimated', absent: 'Unknown source', unpriced: 'Cost missing' };
const quota = (w) => {
  if (!Number.isFinite(w?.used_pct)) return 'unknown';
  return `${w.used_pct}%${w.clock_skew ? ' (clock skew)' : w.old ? ' (old)' : ''}`;
};
const sum = (rows) => rows.reduce((total, row) => total + row.dispatch_count, 0);

function amount(rows) {
  const priced = rows.filter(r => Number.isFinite(r.usd));
  if (!priced.length) return rows.length ? 'Cost unknown' : 'No dispatches';
  const exact = priced.every(r => r.source === 'reported');
  return (exact ? '' : '~') + formatCost(priced.reduce((total, r) => total + r.usd, 0));
}

function Seats({ rows, client }) {
  const [state, setState] = useState(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setState(null);
    client.getSeats().then(({ seats }) => {
      if (!active) return;
      if (!Array.isArray(seats?.value?.seats)) throw new Error('No quota reading');
      setState(seats);
    }).catch(() => { if (active) setState({ unavailable: true }); });
    return () => { active = false; };
  }, [client, revision]);
  if (!state) return <p role="status">Reading seat quotas…</p>;
  const seats = state.value?.seats ?? [];
  const byId = new Map();
  for (const seat of seats) {
    if (seat.id) byId.set(seat.id, byId.has(seat.id) ? null : seat);
  }
  const unmatched = rows.filter(r => !byId.get(r.seat_id));
  const when = Date.parse(state.value?.generated_at);
  return (
    <div className="space-y-2 border-y border-border py-2" data-testid="dispatch-seats">
      <button type="button" className="underline float-right" onClick={() => setRevision(x => x + 1)}>Refresh seat comparison</button>
      <p role="status">{state.unavailable ? 'Seat quotas unavailable' : state.error || state.stale ? 'Last known quota' : 'Seat snapshot'} · {Number.isFinite(when) ? new Date(when).toLocaleString() : 'time unknown'}</p>
      <p className="text-muted-foreground">Quota covers all activity in each rolling window. Costs below cover the selected Compose interval. Only exact seat IDs match.</p>
      {seats.map((seat, i) => {
        const linked = byId.get(seat.id) === seat ? rows.filter(r => r.seat_id === seat.id) : [];
        return <div key={i} className="flex justify-between gap-2 flex-wrap">
          <span>{seat.label || seat.id}{seat.retired ? ' · retired' : ''} · 5h {quota(seat.five_h)} · 7d {quota(seat.seven_d)}</span>
          <span>{linked.length ? `${sum(linked)} linked · ${amount(linked)}` : 'No linked dispatches'}</span>
        </div>;
      })}
      <p>{state.unavailable ? 'Seat match unavailable' : 'Unmatched to seats'} · {sum(unmatched)} dispatches · {amount(unmatched)}</p>
    </div>
  );
}

// Grouping is supplied by the validated dispatch reader. All filters refer to that same interval.
export default function DispatchBreakdown({ current, client }) {
  const [day, setDay] = useState('');
  const [model, setModel] = useState('');
  const [compare, setCompare] = useState(false);
  const [limit, setLimit] = useState(10);
  const all = current.allocations;
  if (!all?.length) return null;
  const options = [...new Set(all.map(r => r.day))].sort().reverse();
  const models = [...new Set(all.map(r => JSON.stringify(r.model)))];
  const rows = all.filter(r => (!day || r.day === day) && (!model || JSON.stringify(r.model) === model));
  const unassigned = rows.filter(r => !r.session_id);
  const unpriced = rows.filter(r => r.usd === null);
  const change = set => e => { set(e.target.value); setLimit(10); };
  return (
    <section aria-label="Dispatch breakdown" className="rounded-lg border border-border bg-card p-3 space-y-3 text-xs [overflow-wrap:anywhere]">
      <h3 className="font-semibold">Dispatch breakdown · {current.ledger.time_zone}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Dispatch day" className="p-1 rounded border border-border bg-background max-w-full" value={day} onChange={change(setDay)}>
          <option value="">All days</option>
          {options.map(d => <option key={d}>{d}</option>)}
        </select>
        <select aria-label="Dispatch model" className="p-1 rounded border border-border bg-background max-w-full" value={model} onChange={change(setModel)}>
          <option value="">All models</option>
          {models.map(m => <option key={m} value={m}>{JSON.parse(m) ?? 'Unknown model'}</option>)}
        </select>
        {client.getSeats && <button className="underline" aria-expanded={compare} onClick={() => setCompare(!compare)}>{compare ? 'Hide seat comparison' : 'Compare seat quotas'}</button>}
      </div>
      <div role="status">
        <strong>{amount(rows)} · {sum(rows)} dispatches</strong> · {sum(unpriced)} without a price
        <p>Without session ID · {sum(unassigned)} dispatches · {amount(unassigned)}</p>
      </div>
      {compare && <Seats rows={rows} client={client} />}
      <div className="flex h-2 rounded overflow-hidden" aria-hidden="true">
        {['reported', 'estimated', 'absent', 'unpriced'].map((s, i) => <span key={s} style={{ flexGrow: sum(rows.filter(r => r.source === s)), background: `hsl(var(--chart-${i + 1}))` }} />)}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {Object.entries(sourceName).map(([s, name], i) => {
          const group = rows.filter(r => r.source === s);
          return group.length ? <span key={s}><span aria-hidden="true" style={{color:`hsl(var(--chart-${i + 1}))`}}>● </span>{name} · {sum(group)}{s !== 'unpriced' && ' · ' + amount(group)}</span> : null;
        })}
      </div>
      <ul className="divide-y divide-border">{rows.slice(0, limit).map((r, index) => (
        <li key={index} className="py-2 flex justify-between flex-wrap gap-1">
          <div className="min-w-0">
            <div>{r.day} · {r.model ?? 'Unknown model'} · {r.session_id ? 'Session ' + r.session_id : 'Session unknown'}</div>
            <p className="text-muted-foreground">{[r.seat_id && 'Seat ' + r.seat_id, r.build_id && 'Build ' + r.build_id, r.step_id && 'Step ' + r.step_id, r.attempt != null && 'Attempt ' + r.attempt].filter(Boolean).join(' · ')}</p>
          </div>
          <span>{sourceName[r.source]} · {r.dispatch_count} {r.dispatch_count === 1 ? 'call' : 'calls'} · {r.usd === null ? 'unpriced' : formatCost(r.usd) + ' total'}</span>
        </li>
      ))}</ul>
      {rows.length > limit && <button className="underline" onClick={() => setLimit(limit + 20)}>Show more ({rows.length - limit} remaining)</button>}
    </section>
  );
}
