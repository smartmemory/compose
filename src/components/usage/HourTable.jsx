/**
 * HourTable — spend by hour (COMP-ROOM-PROJECT B-UH): from, to, state, dollars, and the calls behind the number. One table for
 * the Day card and the Usage page. Times are read in the offset the service sent, so every hour stands in the one zone named above.
 * `loadCalls(start)` answers `GET /api/usage/hourly/calls`.
 */
import React, { useState } from 'react';
import { formatCost } from '../../lib/format-cost.js';
import { notLoadedWords } from '../../lib/sourceWords.js';

const STATE = { complete: 'Complete', running: 'Still counting', not_recorded: 'Not recorded' };
const callWords = (n) => `${n} call${n === 1 ? '' : 's'}`;
const clock = (iso) => String(iso).slice(11, 16);
const dollars = (hour) => (hour.usd == null ? (hour.state === 'running' ? 'Not yet' : 'Unknown') : formatCost(hour.usd, { digits: 2 }));

function Split({ title, rows }) {
  return (
    <div className="min-w-0 flex-1 basis-40">
      <p className="m-0 font-medium">{title}</p>
      <ul className="m-0 list-none p-0">
        {rows.map((r) => (
          <li key={r.name} className="flex justify-between gap-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">{r.name}</span>
            <span className="shrink-0">{formatCost(r.usd, { digits: 2 })}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Calls({ state }) {
  if (state.error) return <p role="alert" className="m-0 text-destructive">{notLoadedWords('Could not read the calls.', state.error)}</p>;
  if (!state.hour) return <p role="status" className="m-0 text-muted-foreground">Reading the calls…</p>;
  const { sessions, models } = state.hour;
  if (!sessions) return <p className="m-0 text-muted-foreground">Which calls these were was not recorded.</p>;
  return <div className="flex flex-wrap gap-x-4 gap-y-2"><Split title="By session" rows={sessions} /><Split title="By model" rows={models ?? []} /></div>;
}

export default function HourTable({ value, loadCalls }) {
  const [open, setOpen] = useState(null); // {start, hour, error}
  const toggle = (start) => {
    if (open?.start === start) { setOpen(null); return; }
    setOpen({ start });
    const settle = (part) => setOpen((now) => (now?.start === start ? { start, ...part } : now)); // a later click wins
    Promise.resolve().then(() => loadCalls(start)).then((body) => settle({ hour: body.hour })).catch((err) => settle({ error: err?.message || 'no answer' }));
  };
  return (
    <div className="text-[12px]">
      <p className="m-0 text-muted-foreground">Times in {value.time_zone || 'an unknown time zone'}</p>
      <table className="w-full tabular-nums" aria-label="Spend by hour">
        <thead className="text-muted-foreground"><tr>
          <th className="text-left font-normal">Hour</th><th className="text-left font-normal">State</th>
          <th className="text-right font-normal">Spend</th><th className="text-right font-normal">Calls</th>
        </tr></thead>
        <tbody>
          {value.buckets.map((h) => {
            const span = `${clock(h.start)} to ${clock(h.end)}`;
            const shown = open?.start === h.start;
            return (
              <React.Fragment key={h.start}>
                <tr data-testid="hour-row" className={h.state === 'complete' ? undefined : 'text-muted-foreground'}>
                  <th scope="row" className="py-0.5 text-left font-normal"><time dateTime={h.start}>{span}</time></th>
                  <td>{STATE[h.state] ?? 'Unknown'}</td>
                  <td className="text-right">{dollars(h)}</td>
                  <td className="text-right">
                    {h.calls > 0 && loadCalls
                      ? <button type="button" className="underline" aria-expanded={shown} aria-label={`${callWords(h.calls)}, ${span}`} onClick={() => toggle(h.start)}>{callWords(h.calls)}</button>
                      : h.calls == null ? '' : callWords(h.calls)}
                  </td>
                </tr>
                {shown && <tr><td colSpan={4} className="border-l-2 border-border py-1 pl-2" data-testid="hour-calls"><Calls state={open} /></td></tr>}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
