import React, { useMemo } from 'react';
import { ArrowRight, GitMerge, List, Network } from 'lucide-react';
import { done } from './model.js';
import { PathBrowser, PathSelection } from './PathBrowser.jsx';
import { parallelPlan, traceLanes } from './parallel.js';
import { LaneDiagram } from './LaneDiagram.jsx';
import { parallelAddress } from './navigation.js';
import './parallel.css';

export function ParallelPaths({ index, data, route, go }) {
  const cluster = route.cluster || '';
  const plan = useMemo(
    () => parallelPlan(index, cluster, route.project, data.project),
    [index, cluster, route.project, data.project],
  );
  const target = index.byId.get(route.target);
  const selected = index.byId.get(route.item);
  const path = useMemo(() => traceLanes(plan, route.target), [plan, route.target]);
  const all = () => go(parallelAddress('', cluster, route.project));
  const aim = (id) => go(parallelAddress(id, cluster, route.project));
  const open = (id) => {
    go({ item: id });
    requestAnimationFrame(() => document.querySelector('.lp-selection')?.scrollIntoView?.({ block: 'nearest' }));
  };
  const depth = path.columns.length;
  const criticalOnly = route.critical === 'yes';
  const rows = route.rows === 'yes';

  return (
    <section className="lane-plan" aria-label="Parallel paths">
      <PathBrowser {...{ cluster, data, route, plan, go, aim }} />
      <div className="rr-panel lp-chart">
        <PathHeader {...{ target, route, path, depth, plan, criticalOnly }}>
          <PathTools {...{ route, all, depth, criticalOnly, go, rows }} />
        </PathHeader>
        {depth ? (
          <>
            <div className="lp-key rr-line">
              <i /> Critical path · Longest by unfinished steps
              <span>A → B means A depends on B</span>
              {!!path.outside && <span>Dashed border · Outside scope</span>}
            </div>
            <LaneDiagram {...{ path, plan, criticalOnly, rows }} selected={selected?.id} inspect={open} />
          </>
        ) : (
          <p className="rr-pad" role="status">
            {route.target
              ? !target
                ? 'This target is unavailable in the current snapshot.'
                : done(target)
                  ? 'This item is complete. No steps remain.'
                  : plan.check.includes(target)
                    ? 'Path unknown. Review missing or disputed prerequisites, inactive dependencies or cycles.'
                    : 'This item is outside the open plan. Inspect its recorded links in the network.'
              : 'No unblocked multi-step chains here. Choose an item from a stage, blocked paths or records needing review.'}
          </p>
        )}
        <div className="lp-foot">
          Each column groups work that can proceed in parallel by dependency order. Timing, capacity and approval are
          separate.
        </div>
      </div>
      {selected && criticalOnly && !path.critical.has(selected.id) && (
        <small role="status">The selected item is outside the critical path.</small>
      )}
      {selected ? (
        <PathSelection {...{ selected, go, aim, open, index, target }} />
      ) : (
        <section className="lp-leaders">
          {plan.leaders.length > 0 && <h3>Explore one target</h3>}
          {plan.leaders.map((r) => (
            <button key={r.id} onClick={() => aim(r.id)} title={r.title}>
              {r.code ?? r.id}
              <ArrowRight />
            </button>
          ))}
        </section>
      )}
    </section>
  );
}

// Show aggregate facts about the full trace even when shorter branches are hidden.
function PathHeader({ target, route, path, depth, plan, criticalOnly, children }) {
  return (
    <div className="rr-line rr-between lp-head">
      <div>
        <h2>{target ? (target.code ?? target.id) : route.target ? 'Target unavailable' : 'Longest open paths'}</h2>
        {target && <small>{target.title}</small>}
        <div className="rr-line lp-facts">
          {depth > 0 && (
            <>
              <b>
                {depth} remaining {depth === 1 ? 'step' : 'steps'}
              </b>
              <span>
                {criticalOnly ? path.critical.size + ' of ' : ''}
                {path.columns.flat().length} items
              </span>
              <span>
                <GitMerge /> {path.joins} {path.joins === 1 ? 'join' : 'joins'}
              </span>
              {path.tied && <span>Tied critical paths</span>}
              {!!path.outside && <span>{path.outside} outside scope</span>}
            </>
          )}
          {!route.target && plan.leaders.length > 1 && <span>{plan.leaders.length} targets</span>}
          {path.blocked && <span className="rr-warn">Blocked path</span>}
        </div>
      </div>
      {children}
    </div>
  );
}

function PathTools({ route, all, depth, criticalOnly, go, rows }) {
  return (
    <div className="rr-line">
      {route.target && <button onClick={all}>Longest in scope</button>}
      {!!depth && (
        <>
          <button aria-pressed={criticalOnly} onClick={() => go({ critical: criticalOnly ? '' : 'yes' })}>
            Critical only
          </button>
          <button onClick={() => go({ rows: rows ? '' : 'yes' })}>
            {rows ? (
              <>
                <Network />
                Diagram
              </>
            ) : (
              <>
                <List />
                Rows
              </>
            )}
          </button>
        </>
      )}
    </div>
  );
}
