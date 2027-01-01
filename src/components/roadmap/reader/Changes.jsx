// Read the event log independently of Git. Only compare verified pairs from the same roadmap.
import React, { useEffect, useMemo, useRef } from 'react';
import { History, ArrowRight } from 'lucide-react';
import { useNavigation } from '../../../lib/navigation.jsx';
import { openLearning, periodLabel } from './historyLinks.js';
import { leavePlace, restorePlace } from './useReader.js';
import { returnToRow } from './navigation.js';
import { day, describe, overlapNote } from './historyModel.js';
import { memberRef, sameShort } from '../../../../lib/roadmap-reader/groups.js';
import { comparisonOf, eventsOf, groupChoices, inChosenGroup, shownSources, sourcesOf } from './historySources.js';
import { HistoryFilters } from './HistoryFilters.jsx';
import { PlanComparison } from './PlanComparison.jsx';
import { stamp } from './model.js';

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const time = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export function Changes(ctx) {
  const { data, route, go, index, report: result } = ctx;
  const sources = useMemo(() => (result.data ? sourcesOf(result.data, data, index) : []), [result.data, data, index]);
  if (!result.data) return <p role="status">{result.error || 'Reading recorded changes…'}</p>;
  const { unopened = [], membersUnread } = result.data;
  // A project named by an old address that is not among them shows nothing of another one in its place.
  const shown = shownSources(sources, route);
  const compared = shown[0];
  const plans = shown.reduce((n, s) => n + s.history.revisions.length, 0);
  const invalid = shown.reduce((n, s) => n + s.history.invalid, 0);
  const withoutLog = shown.filter((s) => !s.history.hasLog);
  const parts = { sources: shown, projects: sources };
  return (
    <>
      <div className="rr-line rr-between rr-history-head">
        <div>
          <h2>Roadmap history</h2>
          <small>
            {data.project ?? data.workspace} · {zone}
          </small>
        </div>
        <div className="rr-line">
          <button aria-pressed={!route.compare} onClick={() => go({ compare: '' })}>
            <History />
            Timeline
          </button>
          <button
            aria-pressed={!!route.compare}
            onClick={() => go({ compare: 'yes', event: '', ...(!route.member && fromMember(route, sources)) })}
          >
            Compare plans
          </button>
        </div>
      </div>
      <p className="rr-key">
        {data.portfolio && !data.enrollment
          ? 'Recorded project changes since this workspace enabled history. Earlier and outside edits may be missing. '
          : 'Gaps may include unrecorded edits. '}
        {plans} {plans === 1 ? 'plan' : 'plans'} saved in Git read so far.{' '}
        {withoutLog.length < shown.length && plans > 0 && 'Git and feature log entries can overlap. '}
        {!!withoutLog.length && 'Feature log unavailable' + (shown.length > 1 ? ' for ' + withoutLog.map((s) => s.name).join(', ') : '') + '. '}
        {invalid > 0 && invalid + ' unreadable entries.'}
      </p>
      {(!!unopened.length || membersUnread) && <NotShown {...{ unopened, membersUnread }} />}
      {(result.more || result.error) && (
        <div className="rr-line rr-key">
          {result.more && (
            <button disabled={result.loading} onClick={result.more}>
              {result.loading ? 'Reading older plans…' : 'Load older plans'}
            </button>
          )}
          {result.error && <span role="alert">{result.error}</span>}
        </div>
      )}
      {!shown.length ? (
        <p className="rr-panel rr-pad" role="status">
          The project you chose is not among the projects open here.{' '}
          <button onClick={() => go({ member: '', group: '', feature: '' }, true)}>Show all projects</button>
        </p>
      ) : route.compare ? (
        <PlanComparison key={compared.workspace} {...comparisonOf(ctx, compared)} projects={sources}
          renderTimeline={() => <Timeline {...ctx} {...parts} bare />} />
      ) : (
        <Timeline {...ctx} {...parts} />
      )}
    </>
  );
}

// Comparing starts with the project the chosen work or group belongs to.
function fromMember({ feature, group }, sources) {
  const named = sources.find((s) => !s.own && [feature, group].some((v) => v?.startsWith(s.workspace + '/')));
  return named && { member: named.workspace };
}

/** Member projects whose changes are missing here, by name and with what helps. */
function NotShown({ unopened, membersUnread }) {
  const named = (reason) => unopened.filter((m) => m.reason === reason).map((m) => m.workspace).join(', ');
  const [closed, unread] = [named('closed'), named('unread')];
  return (
    <p className="rr-warn" role="note">
      {closed && 'Changes of ' + closed + ' are not shown, because it is not open here. Open it once with Switch project, then reload this roadmap. '}
      {unread && 'Changes of ' + unread + ' are not shown, because its roadmap could not be read. Open it to see what it needs, then reload this roadmap. '}
      {membersUnread && 'The list of member projects could not be read, so only the changes of this roadmap are shown. '}
    </p>
  );
}

// A link can name a change on an older page. Read back to it, at most this many pages.
const PAGES_BACK = 10;

/** 'found' | 'reading' | 'absent' for the change the address names, null when it names none. Loads older pages on the way. */
function useAskedChange(route, all, { more, loading, error }, sources) {
  const pages = useRef({ event: null, read: 0 });
  if (pages.current.event !== route.event) pages.current = { event: route.event, read: 0 };
  const found = !!route.event && all.some((e) => e.key === route.event);
  // Each project goes back on its own. The one read least far decides whether the asked day is still ahead.
  const oldest = sources.filter((s) => s.history.next).map((s) => s.history.revisions.at(-1)?.ts).filter(Boolean)
    .reduce((a, b) => (a && Date.parse(a) > Date.parse(b) ? a : b), null);
  const reach = !found && !!route.event && !!more && !error && pages.current.read < PAGES_BACK &&
    (!route.since || !oldest || day(oldest) >= route.since);
  useEffect(() => {
    if (!reach || loading) return;
    pages.current.read++;
    more();
  }, [reach, loading, more]);
  return !route.event ? null : found ? 'found' : !error && (reach || loading) ? 'reading' : 'absent';
}

/** Back from another room: this tab is drawn again after the browser's Back step, so it puts the place back itself. */
function useReturnPlace(list, ready) {
  const back = useRef(false);
  useEffect(() => {
    if (!ready || back.current) return;
    back.current = true;
    const { reader: place, ...rest } = window.history.state ?? {};
    if (!place) return;
    // A late history response must not consume a different tab's Back entry.
    const params = new URLSearchParams(window.location.search);
    if (place.tab != null && (place.tab !== 'history' || params.get('rm_tab') !== 'history')) return;
    if (place.workspace && params.get('rm') !== place.workspace) return;
    window.history.replaceState(rest, '');
    restorePlace(list.current?.closest('.rr'), place);
  }, [list, ready]);
}

/** `bare`: the page around it already has the filters. */
function Timeline({ sources, projects, route: address, go, index, report, bare, onRoadmapSwitch }) {
  const all = useMemo(() => eventsOf(sources), [report.data, address.member, address.compare]);
  // An address can carry the short code of an item, also of one that has left the roadmap. As on the server, one match counts.
  const items = useMemo(() => new Map(projects.flatMap(s => [...s.byId].map(([id, row]) =>
    [s.own ? id : memberRef(s.workspace, id), row]))), [projects]);
  const known = [...new Set([...all.map((e) => e.ref), ...items.keys()])];
  const meant = !address.feature || known.includes(address.feature) ? [address.feature]
    : sameShort(known.map((id) => ({ id })), address.feature).map((row) => row.id);
  const route = { ...address, feature: meant.length === 1 ? meant[0] : address.feature };
  const navigation = useNavigation();
  const list = useRef(null);
  const asked = useAskedChange(route, all, report, sources);
  useReturnPlace(list, asked !== 'reading');
  const filter = (change) => go({ ...change, event: '' }, true);
  const ids = [...new Set([route.feature, ...all.map((e) => e.ref)].filter(Boolean))].sort();
  const events = all.filter(
    (e) =>
      (!route.feature || e.ref === route.feature) &&
      (!route.since || day(e.ts) >= route.since) &&
      (!route.until || day(e.ts) <= route.until) &&
      (!route.group || inChosenGroup(e.from, route.group, e)),
  );
  // A change that was asked for and is not here is said so. Another one is never shown in its place.
  const current = asked ? events.find((e) => e.key === route.event) : events[0];
  const period = route.since || route.until
    ? { from: route.since, to: route.until }
    : current && { from: day(current.ts), to: day(current.ts) };
  function learn() {
    if (current) go({ event: current.key }, true); // so Back shows this change, also when a newer one is recorded meanwhile
    leavePlace(list.current.closest('.rr'));
    openLearning(period, navigation.openView);
  }
  return (
    <>
      <div ref={list}>
        {bare ? <p className="rr-key" role="status">{events.length} recorded {events.length === 1 ? 'change' : 'changes'}</p>
          : <HistoryFilters {...{ route, ids, projects, items }} groups={groupChoices(sources)} set={filter} status={events.length === 1 ? '1 change' : events.length + ' changes'} />}
      </div>
      {navigation?.openView && period && !(period.from && period.to && period.from > period.to) && (
        <div className="rr-line rr-key">
          <button data-rm="learning-period" onClick={learn}>
            Learning for {periodLabel(period)}
            <ArrowRight />
          </button>
          A change and a result in one period stand beside each other. That does not show that one caused the other.
        </div>
      )}
      {asked && !current && (
        <p className="rr-key" role="status">
          {asked === 'reading'
            ? 'Reading older revisions for the change you opened…'
            : 'The change you opened is not among the changes shown. Choose another one, widen the dates or load older plans.'}
        </p>
      )}
      {!events.length ? (
        <p className="rr-panel rr-pad">
          {meant.length > 1 ? '"' + route.feature + '" means more than one item: ' + meant.join(', ') + '. Choose one of them above.'
            // An address can name an item that never was: that is not the same as an item without changes.
            : !meant.length ? 'There is no item "' + route.feature + '" in this roadmap, and no change read so far names it. Choose another one above.'
            : 'No recorded changes match this scope. Coverage is partial.'}
        </p>
      ) : (
        <div className="rr-layout rr-history">
          <div className="rr-panel rr-pad">
            {events.map((e, i) => (
              <React.Fragment key={e.key}>
                {(!i || day(e.ts) !== day(events[i - 1].ts)) && (
                  <h3>{new Date(e.ts).toLocaleDateString(undefined, { dateStyle: 'full' })}</h3>
                )}
                <button
                  className="rr-event"
                  data-rm={e.key}
                  aria-pressed={current?.key === e.key}
                  onClick={() => {
                    go({ event: e.key });
                    requestAnimationFrame(() => document.querySelector('.rr-change')?.focus());
                  }}
                >
                  <time dateTime={e.ts}>{time(e.ts)}</time>
                  <span>
                    <small>
                      {!e.from.own && e.from.name + ' · '}{e.id} · {e.source}
                    </small>
                    <strong>{e.title}</strong> {e.after?.title || e.before?.title}
                    {e.overlap === 'maybe' && <small>{overlapNote(e)}</small>}
                  </span>
                </button>
              </React.Fragment>
            ))}
          </div>
          {current && <aside className="rr-panel rr-pad rr-side rr-change" tabIndex={-1} key={current.key}>
            <button className="rr-return" onClick={returnToRow}>
              ↑ Return to timeline
            </button>
            <small>
              {stamp(current.ts)} · {zone} · {!current.from.own && current.from.name + ' · '}{current.id}
            </small>
            <h2>{current.title}</h2>
            <Delta row={current} />
            {overlapNote(current) && <p className="rr-key" role="note">{overlapNote(current)}</p>}
            {!current.from.own && current.from.byId.has(current.id) && onRoadmapSwitch && (
              <button data-rm={'open-change-' + current.key} onClick={() => onRoadmapSwitch(current.from.workspace, { tab: 'list', item: current.id })}>
                Open {current.id} in {current.from.name}
                <ArrowRight />
              </button>
            )}
            {current.from.own && index.byId.has(current.id) && (
              <button data-rm={'open-change-' + current.key}
                onClick={event => {
                  event.currentTarget.focus({ preventScroll: true });
                  go({ item: current.id, tab: 'list', target: '' });
                }}
              >
                Open {current.id}
                <ArrowRight />
              </button>
            )}
            <details>
              <summary>Author and recorded context</summary>
              <p>
                {current.actor || 'Actor unknown'} · {current.source}
              </p>
              <p>{current.reason || 'No recorded reason'}</p>
              {current.saved && <p>Saved in Git · {current.saved.sha.slice(0, 9)} · {stamp(current.saved.ts)}</p>}
              {current.landings ? <>
                <small>Approved by {current.actor} · {current.ts}</small>
                {current.landings.map(c => <p className="break-all" key={c.repository + c.commit}>
                  {c.repository} · {c.commit} · {c.committedAt}
                </p>)}
              </> : <small>
                {current.ts} · {current.sequence ? 'Change time' : current.source === 'Feature log' ? 'Event time' : 'Commit time and subject'}. Approval unknown.
              </small>}
            </details>
          </aside>}
        </div>
      )}
    </>
  );
}

function Delta({ row }) {
  return (
    <div className="rr-delta">
      <div>
        <small>Before</small>
        {describe(row.before, row.fields)}
      </div>
      <div>
        <small>After</small>
        {describe(row.after, row.fields)}
      </div>
    </div>
  );
}
