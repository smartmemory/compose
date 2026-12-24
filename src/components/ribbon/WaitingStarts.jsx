/**
 * WaitingStarts.jsx — COMP-ROOM-PROJECT B-LQ: the starts that did not go through, on the Day page. Two kinds, never mixed with
 * Cadence's "ready" units: a queued start is tried again by itself, a refused one is not. Each row names its project (from the start
 * itself, else from the lane its work is filed in), the reason, the next try and the tries so far; what nobody recorded says so.
 * `queue` is `launches.queue` of /api/ribbon (contracts/launch-queue.schema.json); null = the store was not read, never "nothing waits".
 */
import React, { useState } from 'react';
import { agoWords } from './now/nowLists.js';

const ALL = 'all';
const UNKNOWN = 'unknown';
const sub = 'text-[12px] text-muted-foreground';
const clock = (t) => new Date(t).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const whenWords = (word, at, now) => (Number.isFinite(at) ? `${word} ${agoWords(at, now)} ago` : `${word}, time not recorded`);

export const projectWords = (row) => row.project ?? 'Project unknown';

/** "Tried once, up to 3 more" / "Tries unknown". `attempt` counts from 0, as the launcher writes it. */
export function triesWords(row) {
  if (!Number.isInteger(row.attempt)) return 'Tries so far unknown';
  const done = row.attempt + 1;
  const base = done === 1 ? 'Tried once' : `Tried ${done} times`;
  return Number.isInteger(row.retry_max) ? `${base}, at most ${plural(row.retry_max, 'retry', 'retries')}` : base;
}

/** When a queued start is tried again; a passed time is said as passed, never as coming. */
export function nextTryWords(row, now) {
  const t = Date.parse(row.frees_at ?? '');
  if (Number.isNaN(t)) return 'Next try: time unknown';
  return t > now ? `Next try after ${clock(t)}` : `Next try was due ${clock(t)}`;
}

function Row({ row, queued, now }) {
  return (
    <li data-testid="waiting-start" data-kind={queued ? 'queued' : 'refused'} className="py-2 border-b border-border last:border-b-0 text-[length:var(--type-body)] min-w-0 break-words">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <b className="min-w-0">{row.label ?? 'Name unknown'}</b>
        <span data-testid="waiting-start-project" title={row.project_source === 'lane' ? 'From the lane this work is filed in' : row.project_source === 'start' ? 'Recorded at the start' : 'No project was recorded for this start'}
          className={row.project ? '' : 'text-muted-foreground'}>{projectWords(row)}</span>
        <span className={sub}>{whenWords(queued ? 'Queued' : 'Refused', Date.parse(row.at), now)}</span>
      </div>
      <div className={sub}>{row.reason || 'Reason unknown'}</div>
      <div className={sub}>{queued ? nextTryWords(row, now) : 'Not queued, so it is not tried again by itself'} · {triesWords(row)}</div>
    </li>
  );
}

/** `now`: milliseconds (phone) or an ISO time (the desktop Day page's window). */
export default function WaitingStarts({ queue, now: nowIn = Date.now() }) {
  const now = typeof nowIn === 'string' ? Date.parse(nowIn) : nowIn;
  const [picked, setPicked] = useState(ALL);
  if (queue === undefined) return null; // a server without this source says nothing
  const heading = 'm-0 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground';
  if (queue === null) {
    return <section data-testid="waiting-starts" className="shrink-0 min-w-0"><h2 className={heading}>Waiting starts</h2><p className={`m-0 ${sub}`}>Waiting starts unknown (the record could not be read).</p></section>;
  }
  const rows = [...(queue.entries ?? []).map((row) => ({ row, queued: true })), ...(queue.refused ?? []).map((row) => ({ row, queued: false }))];
  const names = [...new Set(rows.map(({ row }) => row.project).filter(Boolean))].sort();
  const hasUnknown = rows.some(({ row }) => !row.project);
  // A picked project whose last start went away stays picked and says so: the list never widens by itself.
  const options = picked !== ALL && picked !== UNKNOWN && !names.includes(picked.slice(2)) ? [...names, picked.slice(2)] : names;
  const shown = rows.filter(({ row }) => picked === ALL || (picked === UNKNOWN ? !row.project : row.project === picked.slice(2)));
  return (
    <section data-testid="waiting-starts" className="shrink-0 min-w-0">
      <div className="flex flex-wrap items-center gap-2 mb-1">
        <h2 className={heading}>Waiting starts ({shown.length}{shown.length === rows.length ? '' : ` of ${rows.length}`})</h2>
        {(rows.length > 0 || picked !== ALL) && (
          <select aria-label="Project of the waiting starts" value={picked} onChange={(e) => setPicked(e.target.value)}
            className="rounded-md border border-border bg-background px-2 py-1 text-xs max-w-full">
            <option value={ALL}>All projects</option>
            {options.map((n) => <option key={n} value={`p:${n}`}>{n}</option>)}
            {(hasUnknown || picked === UNKNOWN) && <option value={UNKNOWN}>Project unknown</option>}
          </select>
        )}
      </div>
      {shown.length === 0
        ? <p className={`m-0 ${sub}`} data-testid="waiting-starts-empty">{picked === ALL ? 'No start is queued or was refused.' : 'No start of this project is queued or was refused.'}</p>
        : <ul className="m-0 p-0 list-none">{shown.map(({ row, queued }, i) => <Row key={`${row.mark ?? row.label}:${i}`} row={row} queued={queued} now={now} />)}</ul>}
    </section>
  );
}
