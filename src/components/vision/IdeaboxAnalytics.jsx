import React, { useState, useMemo } from 'react';
import { ChevronDown, ChevronRight, BarChart2 } from 'lucide-react';
import IdeaDestinations from './IdeaDestinations.jsx';
import ExpandVisual from '../ExpandVisual.jsx';
import { ideaMetrics, scored } from './ideaMetrics.js';

function ratio(count, total) {
  if (!total) return '—';
  return new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(count / total);
}

function Bar({ count, total, color }) {
  return (
    <span aria-hidden="true" className="block min-w-6 h-1.5 bg-muted/60 rounded-full overflow-hidden">
      <span className={'block h-full rounded-full ' + color}
        style={{ width: (total ? count * 100 / total : 0) + '%' }} />
    </span>
  );
}

function Breakdown({ title, rows, groups = false }) {
  const [all, setAll] = useState(false);
  const limit = groups ? 5 : 6;
  return (
    <section aria-label={title} className="min-w-0 space-y-2">
      <h4 className="font-semibold">{title} · {rows.length}</h4>
      {groups && <p className="text-muted-foreground">Bars show group size. Counts show promoted / total.</p>}
      {rows.slice(0, all ? rows.length : limit).map(({ key, name, total, promoted }) => (
        <div key={JSON.stringify(key)} className="space-y-1">
          <div className="flex gap-1 items-center justify-between">
            <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
            <span className="shrink-0 tabular-nums">{groups ? `${promoted}/${total} · ${ratio(promoted, total)}` : total}</span>
          </div>
          <Bar count={total} total={rows[0].total} color={groups ? 'bg-cyan-400/70' : 'bg-violet-400/80'} />
        </div>
      ))}
      {rows.length > limit && (
        <button className="underline" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : 'Show all ' + title.toLowerCase()}
        </button>
      )}
    </section>
  );
}

export default function IdeaboxAnalytics({ ideas, killed, matrix, roadmap, unread = null }) {
  const [open, setOpen] = useState(false);
  const metrics = useMemo(() => ideaMetrics(ideas, killed), [ideas, killed]);
  const { total, counts, withoutLink } = metrics;
  const placed = matrix?.filter(scored).length;
  const Icon = open ? ChevronDown : ChevronRight;

  return (
    <div className="mt-1.5">
      <button onClick={() => setOpen(!open)} aria-expanded={open}
        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
        <Icon size={14} /><BarChart2 size={14} /> Analytics
      </button>
      {open && (
        <section data-visual="panel" aria-label="Idea analytics"
          className="mt-2 rounded-lg border border-border bg-card text-xs p-3 space-y-3 [overflow-wrap:anywhere]">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold flex-1">{unread ? 'Workspace' : `Workspace · ${total} saved ideas`}</h3>
            <ExpandVisual name="Idea analytics" />
          </div>
          {matrix && !unread && (
            <div className="space-y-1">
              <p>Current matrix · {placed} of {matrix.length} scored · {matrix.length - placed} unscored</p>
              <Bar count={placed} total={matrix.length} color="bg-emerald-400" />
            </div>
          )}
          {unread ? <p>{unread === 'loading' ? 'Reading the ideas.' : 'The ideas could not be read, so nothing is counted here.'}</p> : !total ? <p>No saved ideas yet.</p> : <>
            <p className="text-muted-foreground">Workspace counts include killed ideas and ignore board filters.
              Each record counts once. Status counts describe each idea today.</p>
            <div className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr))]">
              <section aria-label="Current status" className="space-y-2">
                <h4 className="font-semibold">Current status</h4>
                {Object.entries(counts).map(([name, count]) => (
                  <div key={name} className="grid grid-cols-[6rem_1fr_auto] items-center gap-2">
                    <span>{name}</span>
                    <Bar count={count} total={total} color="bg-blue-400/80" />
                    <span className="tabular-nums">{count}</span>
                  </div>
                ))}
                <p>Promoted · {counts.Promoted} of {total} ({ratio(counts.Promoted, total)})</p>
                <p>Killed · {counts.Killed} of {total} ({ratio(counts.Killed, total)})</p>
                {!!withoutLink && <p className="text-muted-foreground">Promotions without a recorded link · {withoutLink}</p>}
              </section>
              <Breakdown title="Sources" rows={metrics.sources} />
              <Breakdown title="Groups" rows={metrics.groups} groups />
            </div>
            {!!counts.Promoted && <IdeaDestinations ideas={ideas} roadmap={roadmap} />}
          </>}
        </section>
      )}
    </div>
  );
}
