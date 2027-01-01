import React, { useMemo } from 'react';
import { ArrowRight, CircleHelp, GitCompare, GitMerge, List, Network } from 'lucide-react';
import { done, reviewReason } from './model.js';
import { PathBrowser, PathSelection } from './PathBrowser.jsx';
import { parallelPlan, traceLanes } from './parallel.js';
import { LaneDiagram } from './LaneDiagram.jsx';
import { parallelAddress, pickedIds, waveAddress } from './navigation.js';
import { releaseHolds } from './waves.js';
import { PathPair } from './PathPair.jsx';
import { DecisionScenario } from './DecisionScenario.jsx';
import './parallel.css';

export function ParallelPaths({ workspace, index, data, route, go }) {
  const cluster = route.cluster || '';
  const stages = useMemo(
    () =>
      parallelPlan(
        index,
        cluster,
        route.project,
        data.project,
        route.cohort === 'shortlist' ? route.ownerIds ?? new Set() : route.cohort === 'picked' ? pickedIds(route.picks,data) : route.cohort,
      ),
    [index, cluster, route.project, data, route.cohort, route.picks, route.ownerIds],
  );
  const target = index.byId.get(route.target);
  const selected = index.byId.get(route.item);
  const path = useMemo(() => traceLanes(stages, route.target), [stages, route.target]);
  // Keep structural order intact. The same hold excludes a start in the
  // diagram and in execution waves, including a prerequisite outside scope.
  const plan = useMemo(() => ({ ...stages, releaseHolds: releaseHolds(path) }), [stages, path]);
  const heading = React.useRef(null);
  const previousTarget = React.useRef(null);
  // A narrow deep link should open on the chosen chart. A saved visit, a
  // comparison and a selected intermediate step each have their own place.
  React.useLayoutEffect(() => {
    const sameTarget = previousTarget.current === route.target;
    previousTarget.current = route.target;
    if (!route.target || route.panel || (route.item && route.item !== route.target)) return;
    const chart = heading.current?.closest('.lp-chart');
    if (!chart?.clientWidth || chart.clientWidth >= 620 || history.state?.reader?.scroll != null) return;
    if (sameTarget) {
      // Returning from Rows can leave only the switch itself above the fold.
      // Keep the existing position if the first stage is already visible.
      if (route.rows === 'yes') return;
      const stage = chart.querySelector('.lp-stack')?.getBoundingClientRect();
      const reader = chart.closest('.rr')?.getBoundingClientRect();
      if (!stage || !reader || stage.bottom <= reader.bottom) return;
    }
    chart.scrollIntoView({ block: 'start' });
  }, [route.target, route.rows]);
  const aim = (id) => {
    go(parallelAddress(id, cluster, route.project, route.cohort));
    if (!id) return;
    // Only an explicit choice changes focus. Back belongs to the original search result.
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  };
  const all = () => aim('');
  const open = (id) => {
    go({ item: id });
    requestAnimationFrame(() => document.querySelector('.lp-selection')?.scrollIntoView?.({ block: 'nearest' }));
  };
  const depth = path.columns.length;
  const criticalOnly = route.critical === 'yes';
  const rows = route.rows === 'yes';

  return (
    <section className="lane-plan" aria-label="Parallel paths">
      <PathBrowser {...{ cluster, data, route, plan, go, aim, path }} />
      {route.panel === 'pair' ? (
        <PathPair {...{ index, route, go, open }} />
      ) : route.panel === 'decision' ? (
        <DecisionScenario {...{ workspace, data, index, route, go, open }} />
      ) : (
        <div className="rr-line">
          {target && <button data-rm="path-waves" onClick={() => go(waveAddress(target.id))}>Preview target waves</button>}
          <button data-rm="pp-open" onClick={() => go({ panel: 'pair', left: route.left || route.target || route.item })}>
            <GitCompare />
            Compare two targets
          </button>
          <button data-rm="ds-open" onClick={() => go({ panel: 'decision' })}>
            <CircleHelp />
            Try a decision
          </button>
        </div>
      )}
      <div className="rr-panel lp-chart">
        <PathHeader {...{ heading, target, route, path, depth, plan, criticalOnly }}>
          <PathTools {...{ route, all, depth, criticalOnly, go, rows }} />
        </PathHeader>
        {depth ? (
          <>
            <div className="lp-key rr-line">
              <i /> Critical path · Longest by unfinished steps
              <span>A → B means A depends on B</span>
              {!!path.outside && <span>Dashed border · Outside scope</span>}
            </div>
            <LaneDiagram {...{ path, plan, criticalOnly, rows }} target={target?.id} selected={selected?.id} inspect={open} />
          </>
        ) : (
          <p className="rr-pad" role="status">
            {route.target
              ? !target
                ? 'This target is unavailable in the current snapshot.'
                : done(target)
                  ? 'This item is complete. No steps remain.'
                  : plan.check.includes(target)
                    ? unknownPath(index, target)
                    : 'This item is outside the open plan. Inspect its recorded links in the network.'
              : plan.scoped
                ? 'No unblocked paths in this selection. Check blocked items and records needing review.'
                : 'No unblocked multi-step chains here. Choose an item from a stage, blocked paths or records needing review.'}
          </p>
        )}
        <div className="lp-foot">
          Work in the same stage can run in parallel once its own prerequisites clear. This view checks dependency order
          only. It does not reserve seats, approve changes or launch builds.
        </div>
      </div>
      {selected && criticalOnly && !path.critical.has(selected.id) && (
        <small role="status">The selected item is outside the critical path.</small>
      )}
      {selected ? (
        <PathSelection {...{ selected, go, aim, open, index, target }} hold={plan.releaseHolds.get(selected.id)} />
      ) : (
        <section className="lp-leaders">
          {!plan.scoped && plan.leaders.length > 0 && <h3>Explore one target</h3>}
          {!plan.scoped &&
            plan.leaders.map((r) => (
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
function PathHeader({ heading, target, route, path, depth, plan, criticalOnly, children }) {
  const count = path.columns.reduce((n, column) => n + column.length, 0);
  return (
    <div className="rr-line rr-between lp-head">
      <div>
        {route.panel === 'decision' && <small>Recorded plan</small>}
        <h2 ref={heading} tabIndex={-1} data-rm="path-heading">
          {target
            ? target.title || target.code || target.id
            : route.target
              ? 'Target unavailable'
              : plan.scoped
                ? 'Execution order'
                : 'Longest open paths'}
        </h2>
        {target?.title && <small>{target.id}</small>}
        <div className="rr-line lp-facts">
          {depth > 0 && (
            <>
              <b>
                {depth} remaining {depth === 1 ? 'step' : 'steps'}
              </b>
              <span>
                {criticalOnly ? path.critical.size + ' of ' : ''}
                {count} {count === 1 ? 'item' : 'items'}
              </span>
              <span>
                <GitMerge /> {path.joins} {path.joins === 1 ? 'join' : 'joins'}
              </span>
              {path.tied && <span>Tied critical paths</span>}
              {!!path.outside && <span>{path.outside} outside scope</span>}
            </>
          )}
          {!route.target && !plan.scoped && plan.leaders.length > 1 && <span>{plan.leaders.length} targets</span>}
          {path.blocked && <span className="rr-warn">Blocked path</span>}
          {plan.releaseHolds.size > 0 && (
            <span className="rr-warn">{plan.releaseHolds.size} on or behind a release hold</span>
          )}
        </div>
      </div>
      {children}
    </div>
  );
}

function unknownPath(index, target) {
  const reason = reviewReason(index, target);
  return 'Path unknown. ' + (reason === 'Needs review'
    ? 'Review missing or disputed prerequisites, inactive dependencies or cycles.' : reason + '.');
}

function PathTools({ route, all, depth, criticalOnly, go, rows }) {
  return (
    <div className="rr-line">
      {route.target && <button onClick={all}>{route.cohort ? 'All selected paths' : 'Longest in scope'}</button>}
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
