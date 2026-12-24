// Read the event log independently of Git. Only compare verified pairs from the same roadmap.
import React, { useEffect, useMemo, useRef } from 'react';
import { History, ArrowRight } from 'lucide-react';
import { useNavigation } from '../../../lib/navigation.jsx';
import { openLearning, periodLabel } from './historyLinks.js';
import { leavePlace, restorePlace } from './useReader.js';
import { returnToRow } from './navigation.js';
import { compare, day, describe, timeline } from './historyModel.js';
import { stamp } from './model.js';

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const time = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export function Changes(ctx) {
  const { data, route, go, report: result } = ctx;
  if (!result.data) return <p role="status">{result.error || 'Reading recorded changes…'}</p>;
  const { revisions, invalid, hasLog } = result.data;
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
            disabled={revisions.length < 2}
            aria-pressed={!!route.compare}
            onClick={() => go({ compare: 'yes' })}
          >
            Compare plans
          </button>
        </div>
      </div>
      {data.portfolio && !data.enrollment ? (
        <p className="rr-key">
          Recorded project changes since this workspace enabled history. Earlier and outside edits may be missing.
        </p>
      ) : (
        <>
          <p className="rr-key">
            {revisions.length >= 2
              ? 'Recent changes across ' + revisions.length + ' committed roadmap revisions. '
              : 'Comparison needs two readable roadmap revisions. '}
            {hasLog ? 'Git and feature log entries can overlap. ' : 'Feature log unavailable. '}
            {invalid > 0 && invalid + ' unreadable entries. '}Gaps may include unrecorded edits.
          </p>
          <div className="rr-line rr-key">
            Git compares committed roadmap text. Record-only edits appear only when logged.
            {result.more && (
              <button disabled={result.loading} onClick={result.more}>
                {result.loading ? 'Reading older revisions…' : 'Load older revisions'}
              </button>
            )}
            {result.error && <span role="alert">{result.error}</span>}
          </div>
        </>
      )}
      {route.compare && !data.portfolio ? (
        <Compare {...ctx} revisions={revisions} />
      ) : (
        <Timeline {...ctx} history={result.data} />
      )}
    </>
  );
}

// A link can name a change on an older page. Read back to it, at most this many pages.
const PAGES_BACK = 10;

/** 'found' | 'reading' | 'absent' for the change the address names, null when it names none. Loads older pages on the way. */
function useAskedChange(route, all, { more, loading, error }, revisions) {
  const pages = useRef({ event: null, read: 0 });
  if (pages.current.event !== route.event) pages.current = { event: route.event, read: 0 };
  const found = !!route.event && all.some((e) => e.key === route.event);
  const oldest = revisions.at(-1)?.ts;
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
    window.history.replaceState(rest, '');
    restorePlace(list.current?.closest('.rr'), place);
  }, [list, ready]);
}

function Timeline({ history, route, go, index, data, report }) {
  const all = useMemo(() => timeline(history), [history]);
  const navigation = useNavigation();
  const list = useRef(null);
  const asked = useAskedChange(route, all, report, history.revisions);
  useReturnPlace(list, asked !== 'reading');
  const filter = (change) => go({ ...change, event: '' }, true);
  const ids = [...new Set([route.feature, ...all.map((e) => e.id)].filter(Boolean))].sort();
  const events = all.filter(
    (e) =>
      (!route.feature || e.id === route.feature) &&
      (!route.since || day(e.ts) >= route.since) &&
      (!route.until || day(e.ts) <= route.until) &&
      (!route.group || index.byId.get(e.id)?.parent === route.group),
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
      <div className="rr-line rr-filters" ref={list}>
        <label>
          From
          <input type="date" value={route.since || ''} onChange={(e) => filter({ since: e.target.value })} />
        </label>
        <label>
          Through
          <input type="date" value={route.until || ''} onChange={(e) => filter({ until: e.target.value })} />
        </label>
        <label>
          Current group
          <select value={route.group || ''} onChange={(e) => filter({ group: e.target.value })}>
            <option value="">All groups</option>
            {data.blocks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          Feature
          <select value={route.feature || ''} onChange={(e) => filter({ feature: e.target.value })}>
            <option value="">All features</option>
            {ids.map((id) => (
              <option key={id}>{id}</option>
            ))}
          </select>
        </label>
        <button onClick={() => filter({ since: '', until: '', feature: '', group: '' })}>Clear</button>
        <span role="status">{events.length} changes</span>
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
            : 'The change you opened is not among the changes shown. Choose another one, widen the dates or load older revisions.'}
        </p>
      )}
      {!events.length ? (
        <p className="rr-panel rr-pad">No recorded changes match this scope. Coverage is partial.</p>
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
                      {e.id} · {e.source}
                    </small>
                    <strong>{e.title}</strong> {e.after?.title || e.before?.title}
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
              {stamp(current.ts)} · {zone} · {current.id}
            </small>
            <h2>{current.title}</h2>
            <Delta row={current} />
            {index.byId.has(current.id) && (
              <button
                onClick={() =>
                  go({ item: current.id, tab: 'list', target: '' })
                }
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

function Compare({ revisions, route, go }) {
  const find = (sha, fallback) => (sha ? revisions.findIndex((r) => r.sha === sha) : fallback);
  const old = find(route.old, revisions.length - 1),
    recent = find(route.recent, 0);
  const diff = compare(revisions, old, recent);
  return (
    <>
      <div className="rr-line rr-filters">
        {['old', 'recent'].map((key) => (
          <label key={key}>
            {key === 'old' ? 'Earlier' : 'Later'}
            <select
              value={revisions[key === 'old' ? old : recent]?.sha || ''}
              onChange={(e) => go({ [key]: e.target.value })}
            >
              <option value="" disabled>
                Choose revision
              </option>
              {revisions.map((r) => (
                <option value={r.sha} key={r.sha}>
                  {stamp(r.ts)} · {r.sha.slice(0, 9)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {!diff ? (
        <p>Choose a later revision that follows the earlier one.</p>
      ) : (
        <>
          <div className="rr-panel rr-pad">
            <h3>Changes across the roadmap</h3>
            <div className="rr-line rr-summary">
              {['Added', 'Changed', 'Removed'].map((kind, i) => {
                const group = diff.rows.filter((row) =>
                  i === 0 ? !row.before : i === 1 ? row.before && row.after : !row.after,
                );
                return (
                  <div key={kind}>
                    <strong>
                      {group.length} {kind.toLowerCase()}
                    </strong>
                    <span className="rr-dots" aria-hidden="true">
                      {group.slice(0, 60).map((row) => (
                        <i key={row.id} />
                      ))}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
          <p className="rr-key">
            Whole roadmap · {diff.rows.length} changed features · {diff.ignored} ambiguous IDs excluded. Committed
            fields only.
          </p>
          {diff.rows.map((row) => (
            <section key={row.id} className="rr-panel rr-pad rr-compare">
              <h3>
                {row.id} · {row.title}
              </h3>
              <Delta row={row} />
            </section>
          ))}
        </>
      )}
    </>
  );
}
