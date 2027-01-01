// Read-only comparison. Start and approval controls stay in the regular readiness view.
import React, { useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { isRemoteMode } from '../../../lib/wsUrl.js';
import { address } from './proposalApi.js';
import { useRead } from './useReader.js';
import { amount } from './pathPair.js';
import { stamp } from './model.js';
import { waveWidth } from './waves.js';
import { compareWaves, waveScenario, waveReference } from './waveScenario.js';
import { Evidence, LongestPaths, Places, Timings, WaveChange, WaveScope, WhyWave } from './WaveDetails.jsx';
import { PlanRevision } from './PlanRevision.jsx';

export function WaveSimulation({ ctx, live, update, refresh }) {
  const { data, route } = ctx;
  const { waveBase: basis = 'current', machineSlots: machine = '' } = route;
  const cut = data.cut && '?cut=' + encodeURIComponent(data.cut);
  const graph = useRead(data.workspace, cut ? '/plan' + cut : null);
  const family = useRead(data.workspace, cut && data.membershipRevision ? '/composition' + cut : null);
  const waiting = cut && !graph.error && (!graph.data || (data.membershipRevision && !family.data && !family.error));
  const error = graph.error || family.error;
  const input = { ctx, live, basis, machine, update, graph: error ? null : graph.data, family: family.data };
  return <section className="ra ex" aria-label="Wave simulation">
    <div className="rr-panel rr-pad">
      <div className="rr-line rr-between">
        <h2>Compare waves</h2>
        <button onClick={() => update({ simulation: '' })}><ArrowLeft /> Return to readiness</button>
      </div>
      <small>Simulation only. No slots are reserved. No work is approved or started.</small>
      <div className="rr-line ex-controls">
        <WaveScope {...{ data, route, update }} />
        <Places title="Simulated workers" value={route.simulation} set={simulation => update({ simulation })} />
        <Places title="Machine slots" value={machine} set={machineSlots => update({ machineSlots }, true)} optional />
      </div>
      <div className="rr-line rr-between ex-compare">
        <label>Compare against{' '}
          <select value={basis || 'current'} onChange={e => update({ waveBase: e.target.value }, true)}>
            <option value="current">Same selection</option>
            <option value="active">Active plan</option>
            {(ctx.reference || basis === 'saved') && <option value="saved">Saved active plan</option>}
          </select>
        </label>
        <button onClick={refresh}><RefreshCw /> Refresh capacity</button>
      </div>
      <details className="ex-assumptions">
        <summary>{live.checks?.stale ? 'Capacity out of date · Default cap 3' : live.reading?.waveLimit ? 'Capacity evidence · Wave cap ' + live.reading.waveLimit.max
          : 'Live wave cap unavailable · Default cap 3'}</summary>
        <Evidence live={live} />
      </details>
      {!waiting && !input.graph && <p role="status" className="rr-warn">
        Offline simulation using the local roadmap snapshot. {error} Linked sources have no fresh verification.
      </p>}
    </div>
    {waiting ? <p role="status">Checking planning sources…</p> : <Comparison {...input} />}
    <TargetPlanReview ctx={ctx} />
  </section>;
}

function TargetPlanReview({ ctx }) {
  const { data, route, go } = ctx;
  const row = route.selection === 'target' && ctx.index.byId.get(route.target);
  if (!row) return null;
  const target = { workspace: data.workspace, project: row.project, work: row.code };
  return <PlanRevision {...{ data, target, route, go }} />;
}

function Comparison({ ctx, live, basis, machine, graph, family, update }) {
  const { data, route } = ctx;
  const saved = basis === 'saved';
  if (saved && !ctx.reference) return <p role="alert">That active plan was kept in another reading. Choose a current comparison.</p>;
  const active = basis === 'active';
  const base = active ? { ...ctx, route: { ...route, selection: 'active' } } : ctx;
  const sources = { graph, family, reading: live.reading };
  let current, proposed;
  try {
    current = saved ? ctx.reference : waveScenario(base, { ...sources, workers: waveWidth(route, live.reading) });
    proposed = waveScenario(ctx, { ...sources, workers: Number(route.simulation), machine: machine ? Number(machine) : undefined });
  } catch (error) {
    return <p role="alert" className="rr-warn">{error.message}</p>;
  }
  const changes = compareWaves(current, proposed);
  const keep = value => {
    ctx.keepReference(value);
    update({ waveBase: value ? 'saved' : 'active' }, true);
  };
  return <>
    <WaveChange {...{ current, proposed }} />
    <div className="ex-versus">
      <Scenario title={saved ? 'Saved active plan' : active ? 'Active plan' : 'Same selection'} result={current}>
        {ctx.keepReference && active && graph && <button onClick={() => keep(waveReference(current, ctx))}>Keep active plan across reload</button>}
        {saved && <button onClick={() => keep(null)}>Release reference</button>}
      </Scenario>
      <Scenario title="Proposed simulation" result={proposed}>
        {graph && !isRemoteMode() && route.selection === 'target' && route.target &&
          <button data-rm="proposal-from-waves" onClick={() => ctx.go(address('new'))}>Draft a proposal</button>}
      </Scenario>
    </div>
    <div className="rr-panel rr-pad">
      <small>{data.at ? 'Roadmap read ' + stamp(data.at) + '. ' : ''}
        Each wave waits for its slowest item. These estimates exclude idle time and calendar constraints.</small>
      <Moves changes={changes} />
      <LongestPaths result={proposed} />
      <Holds result={proposed} />
    </div>
    <Schedule result={proposed} />
  </>;
}

export function Scenario({ title, result, children, sourceLabel = 'Source' }) {
  const { waves, width, path, revision } = result;
  const unavailable = result.unavailable ?? result.plan.unavailable;
  const held = result.held ?? result.holds.length + result.plan.blocked.length + result.plan.check.length;
  return <section className="rr-panel rr-pad" aria-label={title}>
    <h3>{title}</h3>
    <small title={revision}>{sourceLabel} {revision?.slice(0, 10) || 'unknown'} · {width} parallel {width === 1 ? 'place' : 'places'}</small>
    <div className="ex-count"><b>{waves.length}</b> {waves.length === 1 ? 'wave' : 'waves'} · {amount(path.depth ?? path.columns.length, 'stage')} · {amount(path.outside, 'outside prerequisite')}</div>
    <Timings result={result} />
    {result.at && <small>{stamp(result.at)} · {result.project || 'All projects'} · In memory only</small>}
    {children}
    {!!result.finished?.length && <small>Already complete · {result.finished.join(', ')}</small>}
    {unavailable > 0 && <small className="rr-warn">{unavailable} unavailable in this selection</small>}
    {!!held && <small className="rr-warn">Held work excluded from these waves</small>}
  </section>;
}

// Unplaced members retain their identity. Keep capacity assumptions separate from the items that moved.
export function Moves({ changes: { moved, same, added, removed, gained, lost, retained, unconfirmed, assumptions } }) {
  const state = entry => entry.wave ? 'Wave ' + entry.wave : {
    complete: 'Complete', running: 'Running', held: 'On hold', blocked: 'Blocked',
  }[entry.state];
  return <>
    {assumptions.map(({ key, before, after }) => <p key={key}>
      {key === 'machine' ? 'Machine slots' : 'Simulated workers'} · {before ?? 'No additional limit'} → {after ?? 'No additional limit'}
    </p>)}
    <details>
      <summary>{moved.length} moved · {same} kept their wave · {added.length} added · {removed.length} removed
        {!!retained.length && ' · ' + retained.length + ' retained with a status change or no wave'}
        {!!unconfirmed.length && ' · ' + unconfirmed.length + ' unconfirmed'}
      </summary>
      {!!unconfirmed.length && <p className="rr-warn">Membership unconfirmed · {unconfirmed.join(', ')}</p>}
      {retained.map(({ id, before, after }) => <p key={id}>
        <b>{id}</b> · {state(before)}{state(before) !== state(after) && ' → ' + state(after)}
      </p>)}
      {[...gained, ...lost].map(link => <p key={JSON.stringify(link)}>{link.to} {link.state === 'gained' ? 'now needs' : 'no longer needs'} {link.from}</p>)}
      {moved.map(({ id, from, to }) => <p key={id}><b>{id}</b> · Wave {from} → {to}</p>)}
      {!!added.length && <p>Only in the simulation · {added.join(', ')}</p>}
      {!!removed.length && <p>Only in the reference · {removed.join(', ')}</p>}
    </details>
  </>;
}

export function Holds({ result }) {
  const { plan, holds, problems } = result;
  return <>
    {holds.map(({ row, reason }) => <p className="rr-warn" key={row.id}>{row.id} · {reason}</p>)}
    {plan.blocked.map(row => <p className="rr-warn" key={row.id}>{row.id} · Blocked path</p>)}
    {plan.check.map(row => <p className="rr-warn" key={row.id}>{row.id} · Needs source review</p>)}
    {!!problems.length && <details><summary>Source issues across the roadmap · {problems.length}</summary>
      {problems.map((p, i) => <p key={i}>{p.path.map(id => [id.workspace, id.project, id.work].join('/')).join(' → ')} · {p.reason}</p>)}
    </details>}
  </>;
}

export function Schedule({ result }) {
  const [count, setCount] = useState(12);
  if (!result.waves.length && result.finished?.length && result.timing?.elapsed === 0)
    return <p role="status">All selected work is complete.</p>;
  if (!result.waves.length) return <p role="status">No work can be placed in this simulation.</p>;
  return <section className="rr-panel rr-pad" aria-label="Proposed placements">
    <h3>Proposed placements</h3>
    {result.waves.slice(0, count).map(wave => <div className="ex-row" key={wave.number}>
      <b>Wave {wave.number}</b>
      <div>{wave.items.map(item => <article key={item.row.id}>
        <span><b>{item.row.id}</b> · {item.row.title}</span>
        <small>{item.row.proposed && 'New feature · '}{result.timed?.has(item.row.id) && 'Longest by time · '}
          {item.critical && 'Most steps · '}{item.outside && 'Outside selection · '}
          {item.row.planningFactors?.remainingMinutes == null ? 'Estimate missing' : item.row.planningFactors.remainingMinutes + ' min'}
        </small>
        {item.row.outputs?.map(({ name, source, check }) =>
          <details key={JSON.stringify([source, name])}><summary>Needs {name} from {source}</summary><p>{check}</p></details>)}
        <WhyWave {...{ result, item }} />
      </article>)}</div>
    </div>)}
    {count < result.waves.length && <button onClick={() => setCount(count + 12)}>Show more waves</button>}
  </section>;
}
