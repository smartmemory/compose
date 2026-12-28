import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useWorkspace } from '../../../contexts/WorkspaceContext.jsx';
import { useNavigation } from '../../../lib/navigation.jsx';
import { noRoadmapYet, NO_CHANGES_YET } from '../../../lib/roadmapStart.js';
import { measures } from '../../ribbon/dayReading.jsx';
import { RULE, changesIn, latestChange, when } from '../../roadmap/reader/latestChange.js';
import {
  leaveLearning, learningUrl, openHistory, periodLabel, readPeriod, takeLearningPlace, within,
} from '../../roadmap/reader/historyLinks.js';
import { day } from '../../roadmap/reader/historyModel.js';
import { useHistory } from '../../roadmap/reader/useHistory.js';

/**
 * PlanChanges — the recorded roadmap changes of the period Learning shows (COMP-ROOM-ROADMAP, flow 118). It names two records of
 * one period beside each other and says that this proves no cause. The changes come from the History tab's own route.
 *
 * 1. The period: usePeriod
 * 2. The daily records of an asked period
 * 3. The changes
 */
const link = 'inline-flex items-center gap-1 rounded-md border border-border px-3 py-1.5 font-medium text-primary hover:bg-accent disabled:opacity-60';

// ---- 1. The period --------------------------------------------------------------------------------------------------------
/** The asked period sits in the address, so Back, reload and a copied link keep it. */
export function usePeriod() {
  const [asked, setAsked] = useState(() => readPeriod(window.location.search));
  useEffect(() => {
    const onPop = () => setAsked((was) => {
      const now = readPeriod(window.location.search);
      return now?.from === was?.from && now?.to === was?.to ? was : now;
    });
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const clear = () => {
    window.history.replaceState(window.history.state, '', window.location.pathname + learningUrl(window.location.search, null));
    setAsked(null);
  };
  return { asked, clear };
}

/** Asked for, else the day opened from Day, else the span of the lane's daily records. Null when there is none. */
function shownPeriod(asked, readingDate, records) {
  if (asked) return { period: asked, basis: 'the period you opened' };
  if (readingDate) return { period: { from: readingDate, to: readingDate }, basis: 'the day you opened' };
  const dates = records.map((r) => r.date).filter(Boolean).sort();
  return dates.length ? { period: { from: dates[0], to: dates.at(-1) }, basis: 'the daily records' } : null;
}

// ---- 2. The daily records -------------------------------------------------------------------------------------------------
/** A table; on a phone each day is a short list of named values, since six columns do not fit there. */
function DailyRecords({ records, period, label }) {
  const caption = useId();
  const rows = records.filter((r) => within(period, r.date));
  if (!label) return <p className="text-muted-foreground">No lane is selected, so no daily record is shown.</p>;
  if (!rows.length) return <p className="text-muted-foreground">No daily record of {label} in this period. Its results then are unknown.</p>;
  return (
    <div className="max-h-56 overflow-auto" tabIndex={0} role="region" aria-label={'Daily records of ' + label}>
      <p id={caption} className="pb-1 text-muted-foreground">Daily records of {label} in this period. A day without a record is not listed.</p>
      <table role="table" aria-labelledby={caption} className="w-full text-left tabular-nums max-[639px]:block">
        <thead className="max-[639px]:sr-only"><tr><th className="pr-4 font-medium">Day</th>{measures.map(([key, name]) => <th key={key} className="pr-4 font-medium">{name}</th>)}</tr></thead>
        <tbody className="max-[639px]:block">{rows.map((row) => (
          <tr key={row.date} className="border-t border-border max-[639px]:block max-[639px]:py-1">
            <th scope="row" className="whitespace-nowrap py-1 pr-4 font-normal max-[639px]:block max-[639px]:font-medium">{periodLabel({ from: row.date, to: row.date })}</th>
            {measures.map(([key, name, unit]) => (
              <td key={key} className="whitespace-nowrap pr-4 max-[639px]:flex max-[639px]:justify-between max-[639px]:pr-0">
                <span aria-hidden="true" className="text-muted-foreground min-[640px]:hidden">{name}</span>{Number.isFinite(row[key]) ? row[key] + unit : 'Unknown'}
              </td>
            ))}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

// ---- 3. The changes -------------------------------------------------------------------------------------------------------
/**
 * @param records     the lane's daily records, oldest first
 * @param label       the lane they belong to, null when none is selected
 * @param readingDate the day opened from Day, null when none
 */
export default function PlanChanges({ records, label, readingDate = null }) {
  const { workspace } = useWorkspace();
  const navigation = useNavigation();
  const { asked, clear } = usePeriod();
  const root = useRef(null);
  const shown = useMemo(() => shownPeriod(asked, readingDate, records), [asked, readingDate, records]);
  const period = shown?.period ?? null;
  // Read back until the version before the period, so its first change is among them.
  const reaches = (history) => {
    const oldest = history.revisions.at(-1)?.ts;
    return !period?.from || (!!oldest && day(oldest) < period.from);
  };
  const roadmap = useHistory(workspace?.id ?? null, { enabled: !!period, enough: reaches, scope: period?.from ?? '' });
  const { history, features } = roadmap;
  const change = useMemo(() => (history && period ? latestChange(history, features, period) : null), [history, features, period]);
  const count = useMemo(() => (history && period ? changesIn(history, period).length : 0), [history, period]);
  const partly = roadmap.more && !!history && !reaches(history);

  // Back from History draws this page anew: the scroll and the pressed control return once the changes are there.
  const settled = !!period && roadmap.status !== 'reading';
  useEffect(() => {
    if (!settled) return;
    const place = takeLearningPlace();
    if (!place) return;
    const page = root.current?.closest('.process-surface');
    if (page) page.scrollTop = place.scroll;
    [...(root.current?.querySelectorAll('[data-plan]') ?? [])].find((el) => el.dataset.plan === place.focus)?.focus({ preventScroll: true });
  }, [settled]);

  if (!workspace?.id) return null;
  const open = (event) => (e) => {
    // Only a period somebody opened goes into the address. The lane's own span follows its records.
    leaveLearning(asked || readingDate ? period : null, root.current?.closest('.process-surface')?.scrollTop ?? 0, e.currentTarget.dataset.plan);
    openHistory({ workspace: workspace.id, period, event }, navigation.openView);
  };
  return (
    <section ref={root} aria-label="Roadmap changes in this period" data-testid="process-plan-changes"
      className="flex min-w-0 shrink-0 flex-col gap-2 rounded-lg border border-border bg-card p-3 text-xs [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Roadmap changes in this period</h3>
        {asked && <button type="button" className="text-primary underline" onClick={clear}>Clear period</button>}
      </div>
      {!period && <p className="text-muted-foreground">No period to look at: this selection has no daily records yet.</p>}
      {period && <p><strong>{periodLabel(period)}</strong> · {shown.basis}{roadmap.project ? ' · Roadmap of ' + roadmap.project : ''}</p>}
      {asked && <DailyRecords records={records} period={asked} label={label} />}
      {period && roadmap.status === 'reading' && <p role="status" className="text-muted-foreground">Reading recorded roadmap changes…</p>}
      {period && noRoadmapYet(roadmap.error) && <p className="text-muted-foreground">{NO_CHANGES_YET}</p>}
      {roadmap.error && !noRoadmapYet(roadmap.error) && (
        <p role="alert" style={{ color: 'hsl(var(--warning))' }}>
          Recorded roadmap changes could not be read{history ? ' again. The last reading is shown' : ''}.{' '}
          <button type="button" className="underline" onClick={roadmap.refresh}>Retry</button>
        </p>
      )}
      {period && history && !change && (
        <p className="text-muted-foreground">No change that counts is recorded in this period. Edits outside the record can be missing.</p>
      )}
      {change && (
        <div title={RULE}>
          <p className="text-muted-foreground">Latest in this period · <time dateTime={change.ts}>{when(change.ts)}</time></p>
          <p className="mt-1 text-sm"><strong>{change.title}</strong> · {change.sentence}</p>
          {change.others.length > 0 && (
            <p className="text-muted-foreground">Same step also changed: {change.others.join(', ')}{change.more ? ', ' + change.more + ' more' : ''}</p>
          )}
        </div>
      )}
      {partly && <p className="text-muted-foreground">Older plan versions of this period were not read. History can load them.</p>}
      {navigation?.openView && period && history && (
        <div className="flex flex-wrap gap-2">
          {change && <button type="button" data-plan="change" className={link} onClick={open(change.key)}>Open this change in History <ArrowRight className="h-3.5 w-3.5" /></button>}
          <button type="button" data-plan="all" className={link} onClick={open('')}>
            {count > 1 ? 'All ' + count + ' in History' : 'This period in History'} <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {period && history && (
        <p className="text-muted-foreground">These changes and the results lie in the same period. That does not show that one caused the other.</p>
      )}
    </section>
  );
}
