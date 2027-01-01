import React from 'react';
import { historyCounts, zoneCounts } from '../lookData.js';

/** Separate historical appearances and landings from the current queue. */
export default function DayCounts({ items, quiet, data, day }) {
  const week = day === 'week';
  const today = day === data.days.at(-1)?.date;
  const every = [...items, ...quiet]; // link counts cover the quiet group too (its blocks carry the same marks)
  const unlinked = every.filter((i) => i.linkState === 'unlinked').length;
  const unknown = every.filter((i) => i.linkState === 'unknown').length;
  const ambiguous = every.filter((i) => i.linkState === 'ambiguous').length;
  const z = today ? zoneCounts(items) : historyCounts(every);
  return (
    <div className="text-xs text-muted-foreground shrink-0" data-testid="look-head">
      {today ? <>
        <b className="text-foreground">{data.incomplete && 'at least '}{items.length}</b> {items.length === 1 ? 'item' : 'items'} · <span className="text-red-500">stuck {z.stuck}</span> · moving {z.moving}{z.unstarted > 0 && <> · not started {z.unstarted}</>} · <span className="text-green-600">landed {z.landed}</span>
      </> : <>
        {data.incomplete && 'Partial · '}<b className="text-foreground">{every.length} daily {every.length === 1 ? 'row' : 'rows'}</b>
        {week && <> · {z.units} distinct {z.units === 1 ? 'unit' : 'units'}</>}
        {' · '}<span className="text-green-600">{z.landed} landed {week ? 'this week' : 'that day'}</span>
        {week ? <> · Today · <span className="text-red-500">stuck {z.stuck}</span> · moving {z.moving}{z.unstarted > 0 && <> · not started {z.unstarted}</>}</> : ' · Queue state unknown'}
      </>}
      {quiet.length > 0 && <span data-testid="look-quiet-count"> · open, no stamp today {quiet.length}</span>}
      {' · '}<span data-testid="look-unlinked-count">{unlinked} unlinked</span>
      {ambiguous > 0 && <span data-testid="look-ambiguous-count"> · {ambiguous} ambiguous (several roadmap records)</span>}
      {unknown > 0 && <span data-testid="look-unknown-count"> · {unknown} not checked (roadmap lookup unavailable)</span>}
      <span className="monitor-help"> · Hover or focus for details. Press Enter to inspect.</span>
    </div>
  );
}
