import React, { useMemo, useState } from 'react';
import { Activity, GitBranch, SlidersHorizontal } from 'lucide-react';
import { Coverage, Scope, Attempts, Unverified } from './Activity.jsx';
import { projectSummary } from './observations.js';
import { useHandoffs } from '../../../overview/useHandoffs.js';
import { label, stamp, match } from './model.js';
import { ordering } from './schedule.js';
import { Scenario, Intake, ReviewRequest } from './ChangesForm.jsx';
import './work-views.css';

const modes = [
  ['monitor', Activity, 'Monitoring'],
  ['plan', GitBranch, 'Planning'],
  ['control', SlidersHorizontal, 'Control'],
];
export function WorkViews(ctx) {
  const { data, route, go, observations } = ctx;
  const mode = modes.find(([id]) => id === route.mode)?.[0] ?? 'monitor';
  const summary = projectSummary(data, observations, route.project);
  const handoffs = useHandoffs(data.workspace);
  const row = summary.items.find((f) => f.id === route.watch);
  const focus = (id) => go({ watch: id, item: id });
  const scoped = { ...ctx, mode, handoffs, summary, row, focus };
  return (
    <div className="ra">
      <div className="rr-line rr-between">
        <nav aria-label="Work views" className="rr-line">
          {modes.map(([id, Icon, title]) => (
            <button key={id} onClick={() => go({ mode: id })} aria-current={id === mode ? 'page' : undefined}>
              <Icon />
              {title}
            </button>
          ))}
        </nav>
        <Scope {...ctx} />
      </div>
      <Picker {...scoped} />
      {route.watch && !row ? (
        <p role="alert">
          This feature is outside the current project or snapshot.{' '}
          <button onClick={() => focus('')}>Clear selection</button>
        </p>
      ) : mode === 'monitor' ? (
        <Monitor key={route.project + ':' + route.watch} {...scoped} />
      ) : mode === 'plan' ? (
        <Planning {...scoped} />
      ) : (
        <Control {...scoped} />
      )}
    </div>
  );
}
function Picker({ row, summary, focus, go }) {
  const [query, search] = useState('');
  const results = query.trim() ? summary.items.filter((f) => match(f, query)) : [];
  return (
    <div className="rr-panel rr-pad">
      <div className="rr-line rr-between">
        <div>
          {row ? (
            <>
              <strong>
                {row.id} · {row.title}
              </strong>
              <small>
                {label(row.status)} · {row.priority ?? 'No priority'}
              </small>
            </>
          ) : (
            <strong>All work in scope</strong>
          )}
        </div>
        <div className="rr-line">
          {row && (
            <>
              <button
                onClick={() =>
                  go({
                    tab: 'network',
                    center: row.id,
                    item: row.id,
                    scale: 'features',
                    lens: 'direct',
                    cluster: row.parent,
                    target: row.id,
                  })
                }
              >
                Focus network
              </button>
              <button onClick={() => focus('')}>Clear feature</button>
            </>
          )}
          <input
            type="search"
            aria-label="Select a feature"
            placeholder="Find a feature"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </div>
      </div>
      {query && (
        <div className="net-results">
          <small>{results.length} matches · Showing up to 12</small>
          {results.slice(0, 12).map((r) => (
            <button
              key={r.id}
              onClick={() => {
                focus(r.id);
                search('');
              }}
            >
              {r.id} · {r.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
function Monitor(ctx) {
  const { row, summary, observations: o, go } = ctx;
  const attempts = summary.rows.filter((r) => !row || row.id === r.feature);
  const current = attempts.filter((r) => r.current && r.fresh);
  const states = [
    ['running', 'Running'],
    ['requested', 'Requested'],
    ['queued', 'Queued'],
    ['refused', 'Refused'],
    ['failed', 'Failed'],
    ['ended', 'Ended'],
    ['dequeued', 'Dequeued'],
  ];
  const [filter, set] = useState('');
  const shown = filter ? current.filter((r) => r.state === filter) : attempts;
  return (
    <>
      <Coverage observations={o} />
      <section className="rr-panel rr-pad">
        <div className="rr-line rr-between">
          <h2>Latest attempts</h2>
          <button onClick={() => set('')} aria-pressed={!filter}>
            Include earlier attempts
          </button>
        </div>
        <small>Verified in the past two minutes. Select a column to inspect the attempts.</small>
        <div className="rw-sky">
          {states.map(([state, name]) => {
            const n = current.filter((r) => r.state === state).length;
            return (
              <button key={state} aria-pressed={filter === state} onClick={() => set(filter === state ? '' : state)}>
                <strong>{current.length || o.status === 'empty' ? n : '—'}</strong>
                <span
                  className="rw-building"
                  style={{ height: (n * 85) / (current.length || 1) + 2 + 'px' }}
                  data-state={state}
                />
                {name}
              </button>
            );
          })}
        </div>
        {!shown.length && <p>No verified attempts in this selection.</p>}
      </section>
      <Attempts {...ctx} rows={shown} />
      <HandoffRows {...ctx} />
      {row && (
        <button className="rr-primary" onClick={() => go({ mode: 'plan' })}>
          Plan this feature
        </button>
      )}
      <Unverified observations={o} />
    </>
  );
}
function HandoffRows({ data, handoffs: h, row, route, focus, mode }) {
  const project = row?.project ?? route.project;
  if (!h.workspace || (project && project !== h.project)) return null;
  const available = h.records.filter(
    (r) => !row || (r.features.includes(row.code ?? row.id) && h.project === (row.project ?? data.project)),
  );
  if (!available.length) return null;
  return (
    <section className="rr-panel rr-pad">
      <h3>Work and handoffs · {h.project}</h3>
      <small>
        {h.stale ? 'Last known · ' : ''}
        {stamp(h.asOf)} · {h.monitored ? 'Automatic checks on' : 'Automatic checks off'}
      </small>
      {available.map((record) => {
        const item = h.items.find((i) => i.subject.work === record.work);
        return (
          <div key={record.work} className="rw-record">
            <b>
              {record.work} · {label(record.state)}
            </b>
            {item && (
              <p>
                {item.responsible} · {item.nextAction} {item.checkAt && '· Check ' + stamp(item.checkAt)}
              </p>
            )}
            {mode === 'control' && h.mayRequest && !h.stale && record.state === 'filed' && (
              <ReviewRequest data={data} handoffs={h} work={record.work} />
            )}
            {!record.features.length && <small>Unlinked work</small>}
            {record.features.map((code) => {
              const id = data.portfolio ? h.project + ':' + code : code;
              return data.features.some(
                (f) => f.id === id && !f.ambiguous && (f.project ?? data.project) === h.project,
              ) ? (
                <button key={id} onClick={() => focus(id)}>
                  {id}
                </button>
              ) : (
                <small key={id}>{id} · Unresolved link</small>
              );
            })}
          </div>
        );
      })}
    </section>
  );
}
function Planning(ctx) {
  const { index, route, data, row, focus, go, refresh } = ctx;
  const plan = useMemo(() => ordering(index, route.project, data.project), [index, route.project, data.project]);
  const groups = [
    ...plan.layers.map(([n, items]) => ['Stage ' + n, items]),
    ['Blocked path', plan.blocked],
    ['Needs review', plan.check],
  ];
  return (
    <>
      {row && <Scenario key={row.id} {...{ row, data, index, go, refresh }} />}
      <section className="rr-panel rr-pad">
        <h2>
          Parallel work · {plan.total.toLocaleString()} open {plan.total === 1 ? 'item' : 'items'}
        </h2>
        <small>
          Each stage adds one unfinished prerequisite step. Items at the same stage can be independent. Capacity,
          build checks and approval still apply.
        </small>
        <div className="rr-line">
          <small>
            {plan.layers.length} {plan.layers.length === 1 ? 'stage' : 'stages'} · {plan.blocked.length} on blocked
            paths · {plan.check.length} need review
          </small>
        </div>
        <div className="rw-board" tabIndex={0} aria-label="Parallel planning stages">
          {groups
            .filter(([, items]) => items.length)
            .map(([title, items]) => (
              <Column key={title + route.project} {...{ title, items, focus, row }} />
            ))}
        </div>
      </section>
    </>
  );
}
function Column({ title, items, focus, row }) {
  const [limit, set] = useState(12);
  return (
    <section>
      <h3>
        {title} · {items.length}
      </h3>
      {items.slice(0, limit).map((f) => (
        <button key={f.id} aria-pressed={row?.id === f.id} onClick={() => focus(f.id)}>
          <b>
            {f.id} · {f.priority ?? label(f.status)}
          </b>
          {f.title}
        </button>
      ))}
      {limit < items.length && <button onClick={() => set(limit + 20)}>Show more</button>}
    </section>
  );
}
function Control(ctx) {
  const { row, data, handoffs, go } = ctx;
  const canFile =
    row &&
    !row.ambiguous &&
    !row.invalidRecord &&
    handoffs.canFile &&
    !handoffs.stale &&
    handoffs.project === (row.project ?? data.project);
  return (
    <>
      <section className="rr-panel rr-pad ra">
        <h2>Control</h2>
        {row ? (
          <>
            <p>
              {row.depends_on.length} {row.depends_on.length === 1 ? 'prerequisite' : 'prerequisites'} ·{' '}
              {row.build_requirements?.length ?? 0} declared execution requirements
            </p>
            <button onClick={() => go({ tab: 'graph', target: row.id, item: row.id, scale: 'features' })}>
              Trace dependencies
            </button>
          </>
        ) : (
          <p>Choose a feature to inspect its work and available actions.</p>
        )}
        {canFile ? (
          <Intake key={row.id} {...{ row, data, handoffs }} />
        ) : (
          row && <p role="status">Filing is unavailable for this project or role.</p>
        )}
        <small>Filing leaves work unassigned. Execution stays with the existing launcher and approval process.</small>
      </section>
      <HandoffRows {...ctx} />
    </>
  );
}
