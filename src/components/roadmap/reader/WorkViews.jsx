import { PlanCalendar } from './PlanningFactors.jsx';
import React, { useMemo, useState } from 'react';
import { Execution, Learning } from './Execution.jsx';
import CompletionReview from './CompletionReview.jsx';
import { LaunchControl } from './LaunchControl.jsx';
import { Activity, GitBranch, SlidersHorizontal, Layers, ChartColumn } from 'lucide-react';
import { Coverage, Scope, Attempts, Unverified } from './Activity.jsx';
import { projectSummary } from './observations.js';
import { useHandoffs } from '../../../overview/useHandoffs.js';
import { label, stamp, saidOf, statusWord, match } from './model.js';
import { matchesScope } from './parallel.js';
import { parallelAddress, pickedIds, waveAddress, waveScope } from './navigation.js';
import { ordering } from './schedule.js';
import { Scenario, Intake, ReviewRequest } from './ChangesForm.jsx';
import './work-views.css';
import useKeptFilter from '../../../lib/useKeptFilter.js';

const modes = [
  ['monitor', Activity, 'Monitoring'],
  ['plan', GitBranch, 'Planning'],
  ['waves', Layers, 'Readiness & waves'],
  ['control', SlidersHorizontal, 'Control'],
  ['learning', ChartColumn, 'Learning'],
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
            <button
              key={id}
              onClick={() => go({ mode: id, wave: '', ...(['waves', 'learning'].includes(id) ? { watch: '' } : {}) })}
              aria-current={id === mode ? 'page' : undefined}
            >
              <Icon />
              {title}
            </button>
          ))}
        </nav>
        <Scope {...ctx} />
      </div>
      {!['waves', 'learning'].includes(mode) && <Picker {...scoped} />}
      {route.watch && !row ? (
        <p role="alert">
          This feature is outside the current project or snapshot.{' '}
          <button onClick={() => focus('')}>Clear selection</button>
        </p>
      ) : mode === 'monitor' ? (
        <Monitor key={route.project + ':' + route.watch} {...scoped} />
      ) : mode === 'plan' ? (
        <Planning {...scoped} />
      ) : mode === 'waves' ? (
        <Execution {...scoped} />
      ) : mode === 'learning' ? (
        <Learning {...scoped} />
      ) : (
        <Control {...scoped} />
      )}
    </div>
  );
}
function Picker({ row, summary, focus, go }) {
  const working = summary.running.some((r) => r.feature === row?.id);
  const [query, search] = useKeptFilter(['roadmap work', 'feature']);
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
                {saidOf(row) === 'PLANNED' && working ? 'Running' : statusWord(saidOf(row))} · {row.priority ?? 'No priority'}
              </small>
            </>
          ) : (
            <strong>All work in scope</strong>
          )}
        </div>
        <div className="rr-line">
          {row && (
            <>
              <button data-rm="work-waves" onClick={() => go(waveAddress(row.id))}>Preview target waves</button>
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
  const wave = pickedIds(ctx.route.wave);
  const attempts = summary.rows.filter(
    (r) => (!ctx.route.wave || wave.has(r.feature)) && (!row || row.id === r.feature),
  );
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
  const [filter, set] = useKeptFilter(['roadmap work', 'attempts']);
  const shown = filter ? current.filter((r) => r.state === filter) : attempts;
  return (
    <>
      {ctx.route.wave && (
        <div className="rr-panel rr-pad">
          <div className="rr-line rr-between">
            <h3>Monitoring wave · {wave.size} planned</h3>
            <button onClick={() => go({ mode: 'waves', watch: '', wave: '' })}>Back to waves</button>
            <button onClick={() => go({ wave: '', watch: '' })}>All attempts</button>
          </div>
          {[...wave].map((id) => {
            const r = ctx.index.byId.get(id),
              a = attempts.find((v) => v.feature === id && v.current);
            return (
              <button key={id} onClick={() => go({ watch: id, wave: '' })}>
                {r?.title ?? id} · {a ? (a.fresh ? '' : 'Last known · ') + label(a.state) : 'No verified attempt'}
              </button>
            );
          })}
        </div>
      )}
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
      {!ctx.route.wave && <HandoffRows {...ctx} />}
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
  if (!h.workspace || (project && project !== h.roadmapProject)) return null;
  const available = h.records.filter(
    (r) => !row || (r.features.includes(row.code ?? row.id) && h.roadmapProject === (row.project ?? data.project)),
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
              const id = data.portfolio ? h.roadmapProject + ':' + code : code;
              return data.features.some(
                (f) => f.id === id && !f.ambiguous && (f.project ?? data.project) === h.roadmapProject,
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
  const all = [...plan.layers.flatMap(([, rows]) => rows), ...plan.blocked, ...plan.check];
  const active = all.filter((f) => f.commitment === 'active').length;
  const selection = route.selection || 'all';
  const picked = pickedIds(route.picks, data);
  const scope = waveScope({ ...route, selection }, data);
  const filter = (rows) => rows.filter((f) => matchesScope(f, scope));
  const stages = plan.layers.map(([n, items]) => ['Stage ' + n, filter(items)]).filter(([, items]) => items.length);
  const blocked = filter(plan.blocked);
  const check = filter(plan.check);
  const groups = [...stages, ['Blocked path', blocked], ['Needs review', check]];
  const pickedCount = all.filter((f) => picked.has(f.id)).length;
  const explore = () =>
    go(
      ['all', 'target'].includes(selection)
        ? parallelAddress(selection === 'target' ? route.target : row?.id, '', route.project)
        : parallelAddress('', '', route.project, selection),
    );
  return (
    <>
      {row && <Scenario key={row.id} {...{ row, data, index, go, refresh }} />}
      <PlanCalendar rows={filter(all)} focus={focus} />
      <section className="rr-panel rr-pad">
        <p className="rr-line" aria-label="Delivery process">
          <a href="?view=ideabox">Ideabox</a> → Backlog → Planned → Build → Review → Landed → Verify and learn
        </p>
        <button onClick={() => go({ mode: 'waves', selection, watch: '', wave: '' })}>
          <Layers /> Preview waves
        </button>
        <button onClick={explore}>
          <GitBranch />
          Explore parallel paths
        </button>
        {selection === 'picked' ? (
          <button onClick={() => go({ tab: 'grooming', items: route.picks?.startsWith('{') ? '' : '1', item: '' })}>
            Back to grooming
          </button>
        ) : (
          <button
            onClick={() => go({ tab: 'grooming', bucket: '', check: '', query: '', items: '', offset: '', picks: '' })}
          >
            Review backlog
          </button>
        )}
        <nav className="rr-line" aria-label="Delivery commitment">
          {[
            ['all', 'All open', plan.total],
            ['active', 'Active plan', active],
            ['backlog', 'Backlog', plan.total - active],
            ...(route.ownerIds ? [['shortlist', 'Portfolio shortlist', all.filter(f => route.ownerIds.has(f.id)).length]] : []),
            ...(picked.size || selection === 'picked' ? [['picked', 'Grooming selection', pickedCount]] : []),
          ].map(([id, title, count]) => (
            <button key={id} aria-pressed={selection === id} onClick={() => go({ selection: id })}>
              {title} · {count.toLocaleString()}
            </button>
          ))}
        </nav>
        <small>
          Select a backlog item for the active plan before starting a build. Planning alone never launches work. Backlog
          includes items without a recorded selection. Stages account for prerequisites outside this filter.
        </small>
        {selection === 'active' && !active && (
          <p role="status">No open items explicitly selected. Choose a feature to preview adding it to the plan.</p>
        )}
        <h2>
          {selection === 'all' ? (
            <>
              Parallel work · {plan.total.toLocaleString()} open {plan.total === 1 ? 'item' : 'items'}
            </>
          ) : selection === 'target' ? (
            'Target · ' + (route.target || 'Choose a target in waves')
          ) : selection === 'active' ? (
            'Active plan'
          ) : selection === 'shortlist' ? (
            'Portfolio shortlist'
          ) : selection === 'picked' ? (
            'Grooming selection'
          ) : (
            'Backlog'
          )}
        </h2>
        <small>
          Each stage adds one unfinished prerequisite step. Items at the same stage can be independent. Capacity, build
          checks and approval still apply.
        </small>
        <div className="rr-line">
          <small>
            {stages.length} {stages.length === 1 ? 'stage' : 'stages'} represented · {blocked.length} on blocked paths ·{' '}
            {check.length} need review
            {selection === 'picked' && pickedCount < picked.size && (
              <span className="rr-warn"> · {picked.size - pickedCount} no longer open or available in this scope</span>
            )}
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
            {f.id} · {f.priority ?? statusWord(saidOf(f))}
            {f.commitment === 'active' ? ' · Active plan' : ''}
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
    handoffs.roadmapProject === (row.project ?? data.project);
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
      {row && <CompletionReview key={row.id + data.revision} {...ctx} />}
      {row && <LaunchControl key={row.id} {...ctx} />}
      <HandoffRows {...ctx} />
    </>
  );
}
