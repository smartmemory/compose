import React from 'react';
import { Activity as Pulse, ChevronRight, Boxes, RefreshCw } from 'lucide-react';
import { label, stamp } from './model.js';
import { projectsFor, projectSummary } from './observations.js';
import { Portfolio } from './Portfolio.jsx';
import './activity.css';
import { CombinedRoadmap } from './CombinedRoadmap.jsx';

const messages = {
  loading: 'Reading activity…',
  empty: 'No launch events recorded',
  failed: 'Read failed',
  stale: 'Last known activity is stale',
  denied: 'Activity access denied',
  unavailable: 'Activity source unavailable',
  unverified: 'No verified attempts',
  expired: 'Snapshot expired. Reload the roadmap.',
  ok: 'Recent observations',
};
export function Coverage({ observations: o }) {
  return (
    <section className="rr-panel rr-pad rr-line rr-between" aria-label="Activity coverage">
      <div role="status">
        <strong className={o.status === 'ok' ? '' : 'rr-warn'}>
          <Pulse /> {messages[o.status]}
        </strong>
        {o.last && (
          <small>
            Last successful read {stamp(o.last.readAt)} · {o.age}s ago · {label(o.last.coverage)} coverage
          </small>
        )}
        {o.last?.replayError && <small role="alert">Historical launch evidence unavailable</small>}
        {o.last?.cadence && (
          <small>
            Cadence ·{' '}
            {o.last.cadence.status === 'unavailable' ? (
              'unavailable'
            ) : (
              <>
                {o.last.cadence.status === 'stale' ? 'Last known · ' : ''}
                {stamp(o.last.cadence.at)} · Account readings · {o.last.cadence.open} open · {o.last.cadence.closed}{' '}
                closed · {o.last.cadence.unknown} unknown. Free seats unverified.
              </>
            )}
          </small>
        )}
        {o.last?.coverage === 'partial' && (
          <small>Totals exclude unverified events. Missing reports cannot establish idle capacity.</small>
        )}
      </div>
      <button onClick={o.refresh}>
        <RefreshCw />
        Check now
      </button>
    </section>
  );
}
export function Scope({ data, route, go }) {
  return (
    <select
      aria-label="Activity project"
      value={route.project || ''}
      onChange={(e) => go({ project: e.target.value, watch: '', job: '',wave:'' })}
    >
      <option value="">All projects</option>
      {projectsFor(data).map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}
export function PortfolioView(ctx) {
  const { data, go, route, observations: o } = ctx;
  const projects = projectsFor(data).filter((p) => !route.project || p.id === route.project);
  const drill = (id) =>
    go({
      tab: 'network',
      scale: 'features',
      cluster: data.portfolio && !data.enrollment ? id : '',
      center: '',
      item: '',
      target: '',
      find: '',
      source: '',
      dest: '',
    });
  return (
    <div className="ra">
      <div className="rr-line rr-between">
        <h2>Portfolio</h2>
        <Scope {...ctx} />
      </div>
      <Coverage observations={o} />
      <CombinedRoadmap {...ctx} />
      <div className="ra-projects">
        {projects.map((p) => {
          const s = projectSummary(data, o, p.id);
          const total = s.confirmed.length;
          return (
            <section key={p.id} className="rr-panel rr-pad">
              <div className="rr-line rr-between">
                <h3>
                  <Boxes /> {p.name}
                </h3>
                <small>{p.id}</small>
              </div>
              <button
                className="ra-number"
                onClick={() =>
                  go({
                    tab: 'list',
                    group: data.portfolio && !data.enrollment ? p.id : '',
                    page: '',
                    q: '',
                    status: '',
                    item: '',
                  })
                }
              >
                {total.toLocaleString()} {total === 1 ? 'record' : 'records'} <ChevronRight />
              </button>
              <div className="rr-meter" aria-hidden="true">
                {[s.complete, s.active, s.blocked].map((n, i) => (
                  <i key={i} style={{ width: (n * 100) / (total || 1) + '%' }} />
                ))}
              </div>
              <p>
                {s.complete} complete · {s.active} in progress or partial · {s.blocked} blocked
              </p>
              {!!(s.items.length - total) && (
                <small>{s.items.length - total} disputed or invalid records excluded</small>
              )}
              <button onClick={() => go({ tab: 'activity', project: p.id, watch: '', job: '' })}>
                {s.running.length
                  ? s.running.length + ' observed running'
                  : s.current.length
                    ? s.current.length + ' recent'
                    : 'Check activity'}
                <ChevronRight />
              </button>
              <button onClick={() => drill(p.id)}>Dependencies</button>
            </section>
          );
        })}
      </div>
      {!projects.length && <p>No matching project. Select a project in this workspace.</p>}
      {data.portfolio ? (
        <>
          <h3>Product relationships and resources</h3>
          <Portfolio
            portfolio={{
              ...data.portfolio,
              projects,
              products: data.portfolio.products.filter((p) => projects.some((q) => q.product === p.id)),
            }}
            names={data.portfolio.products}
            drill={drill}
          />
        </>
      ) : (
        <p className="rr-key">Using the source project. Product and repository membership has not been declared.</p>
      )}
    </div>
  );
}

export function ActivityView(ctx) {
  const { data, route, go, observations: o, index } = ctx;
  const rows = projectSummary(data, o, route.project).rows.filter((r) => !route.watch || r.feature === route.watch);
  return (
    <div className="ra">
      <div className="rr-line rr-between">
        <h2>Current activity</h2>
        <Scope {...ctx} />
      </div>
      <Coverage observations={o} />
      {route.watch && (
        <div className="rr-line">
          <strong>
            {route.watch} · {index.byId.get(route.watch)?.title}
          </strong>
          <button onClick={() => go({ watch: '' })}>Clear feature</button>
          <button onClick={() => go({ tab: 'list', item: route.watch, group: '', q: '', status: '', page: '' })}>
            Feature detail
          </button>
        </div>
      )}
      <Attempts {...ctx} rows={rows} />
      {o.last && !rows.length && (route.watch || route.project) && (
        <p>
          No verified attempts match these filters.{' '}
          <button onClick={() => go({ watch: '', project: '' })}>Show all projects</button>
        </p>
      )}
      <Unverified observations={o} />
    </div>
  );
}
export function Attempts({ rows, index, go }) {
  const [limit, more] = React.useState(30);
  return (
    <section className="ra" aria-label="Verified attempts">
      {rows.slice(0, limit).map((r) => (
        <article key={JSON.stringify([r.job, r.attempt, r.retry])} className="rr-panel rr-pad">
          <div className="rr-line rr-between">
            <button onClick={() => go({ tab: 'list', item: r.feature, group: '', q: '', status: '', page: '' })}>
              {r.feature} · {index.byId.get(r.feature)?.title}
              <ChevronRight />
            </button>
            <b className={r.current && r.fresh ? '' : 'rr-warn'}>
              {!r.current ? 'Earlier attempt · ' : !r.fresh ? 'Last known · ' : ''}
              {label(r.state)}
            </b>
          </div>
          <p>
            {r.unit} · {r.step} · Attempt {r.attempt} · Gate retry {r.retry}
          </p>
          <small>
            {r.recovered && 'Reconciled from history · '}
            {r.cadenceListed != null &&
              (r.cadenceListed ? 'Listed by Cadence at launch · ' : 'Absent from Cadence list at launch · ')}
            Observed {stamp(r.at)} · {r.responsible} · Next check {stamp(r.checkAt)}
          </small>
          <details>
            <summary>Job and run evidence</summary>
            <p>
              Job {r.job} · Run {r.run} · {r.wave ? 'Wave ' + r.wave : 'No wave recorded'}
            </p>
            <small>
              Project {r.project} · Verified against {r.evidence}. Ended attempts do not establish a landing.
            </small>
          </details>
        </article>
      ))}
      {limit < rows.length && <button onClick={() => more(limit + 30)}>Show more attempts</button>}
    </section>
  );
}
export function Unverified({ observations: { last } }) {
  if (!last || (!last.unverified.length && !last.invalid)) return null;
  return (
    <section className="rr-panel rr-pad">
      <h3>Unverified events · Entire workspace</h3>
      {last.unverified.map((b) => (
        <div key={b.reason}>
          <p>
            {b.count.toLocaleString()} · {b.reason}
            {b.at && <small>Latest {stamp(b.at)}</small>}
          </p>
          <div className="ra-bars">
            {Object.entries(b.byEvent)
              .sort((a, b) => b[1] - a[1])
              .map(([kind, n]) => (
                <div key={kind}>
                  <span>{label(kind)}</span>
                  <div className="rr-meter">
                    <i style={{ width: (n * 100) / b.count + '%' }} />
                  </div>
                  <span>{n.toLocaleString()}</span>
                </div>
              ))}
          </div>
          {!!b.recent.length && (
            <details>
              <summary>Recent unit events</summary>
              {b.recent.map((e, i) => (
                <p key={i}>
                  {e.unit} · {label(e.kind)} · {stamp(e.at)}
                </p>
              ))}
            </details>
          )}
        </div>
      ))}
      {!!last.invalid && <p>{last.invalid} unreadable entries</p>}
      <small>Events can describe the same work. These counts are separate from verified attempts.</small>
    </section>
  );
}
