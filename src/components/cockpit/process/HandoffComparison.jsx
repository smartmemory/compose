import React, { useEffect, useState } from 'react';
import { useWorkspace } from '../../../contexts/WorkspaceContext.jsx';
import { isRemoteMode } from '../../../lib/wsUrl.js';
import { wsFetch } from '../../../lib/wsFetch.js';
import ExpandVisual from '../../ExpandVisual.jsx';
import { amount, count, reading } from './LaneMeasures.jsx';

/**
 * HandoffComparison — handoffs on time, late and recovered over the same dates (COMP-ROOM-LEARNING, LEARNING-6).
 * Figures and grouping come from `lib/work-handoff-comparison.js` through the work control route. Reading only.
 *
 * 1. The words
 * 2. The three groups
 * 3. One handoff and its receipts
 * 4. The section
 */

// ---- 1. The words ------------------------------------------------------------------------------------------------------
const GROUPS = [
  ['onTime','On time','No check has been missed so far.'],
  ['late','Late','A check passed while somebody was expected to act, and no step of the work followed.'],
  ['recovered','Recovered','Late first, then the work went on, or a new attempt took over.'],
];
const TIMES = [
  ['acceptance','Delivered to accepted'],
  ['firstEvidence','Accepted to first evidence'],
  ['verification','Returned to verified'],
];
const STATES = {
  uncertain:'uncertain', held:'held', submitted:'waiting for verification', offered:'waiting for acceptance',
  accepted:'accepted', active:'in progress', verified:'verified', retired:'ended without a result',
};
const STEPS = {
  offer:'Offered', delivered:'Delivered', accept:'Accepted', progress:'Progress reported', block:'Held', submit:'Returned',
  verify:'Verified', retire:'Ended', inspect:'Checked by Compose', reconcile:'Run looked up', bind_run:'Run started',
};
const format = new Intl.NumberFormat('en-US',{maximumFractionDigits:1});
const minutes = amount(' min', n => format.format(n) + ' min');
const day = ms => new Date(ms).toISOString().slice(0,10);
const stamp = at => at ? new Date(at).toLocaleString() : 'time not recorded';
const input = 'block max-w-full rounded border border-border bg-background px-2 py-1.5 text-foreground';
const button = input + ' hover:bg-accent disabled:opacity-50';
const FIRST = 10;

// ---- 2. The three groups -----------------------------------------------------------------------------------------------
function Group({ id, title, meaning, group, floor }) {
  return <div role="group" aria-label={title} data-group={id} className="min-w-0 space-y-2 rounded-md border border-border p-2">
    <div className="flex flex-wrap items-baseline gap-x-2">
      <strong className="text-sm">{title}</strong>
      <span className="tabular-nums">{count(group.count,'handoff')}</span>
      {group.count > 0 && <span className="text-muted-foreground">{group.verified} verified · {group.open} still open</span>}
    </div>
    <p className="text-muted-foreground">{meaning}</p>
    {TIMES.map(([time,label]) => {
      const [value,note] = reading(minutes, group.times[time], floor);
      return <div key={time}>
        <div className="text-muted-foreground">{label}</div>
        <strong className="tabular-nums">{value}</strong>{note && <span className="text-muted-foreground"> {note}</span>}
      </div>;
    })}
  </div>;
}

// ---- 3. One handoff and its receipts -------------------------------------------------------------------------------------
function Handoff({ item }) {
  const [, title] = GROUPS.find(([id]) => id === item.group);
  return <details className="border-t border-border py-2">
    <summary className="cursor-pointer"><strong>{item.title || 'Untitled handoff'}</strong> · {title} · {STATES[item.state] ?? 'state not known'}
      <span className="block text-muted-foreground">Offered {stamp(item.offeredAt)}{item.replaces ? ' · took over from a late attempt' : ''}</span>
    </summary>
    {item.missed.map((m,i) => <p key={i}>Missed while {STATES[m.waitingIn] ?? 'open'}: due {stamp(m.dueAt)}, {m.foundAt ? 'seen ' + stamp(m.foundAt) : 'nothing recorded since'}.</p>)}
    <dl className="grid grid-cols-[auto_1fr] gap-x-3">
      {TIMES.map(([time,label]) => <React.Fragment key={time}>
        <dt className="text-muted-foreground">{label}</dt>
        <dd>{item.times[time].missing ? {none:'not recorded',unreadable:'unreadable'}[item.times[time].missing] : format.format(item.times[time].value) + ' min'}</dd>
      </React.Fragment>)}
    </dl>
    <ol aria-label="Receipts" className="mt-1 space-y-1">
      {item.steps.map((step,i) => <li key={i} className="flex flex-wrap gap-x-2">
        <span>{STEPS[step.op] ?? 'Other step'}</span>
        <span className="text-muted-foreground">{stamp(step.at)} · {step.actor || 'by whom is not recorded'}{step.evidence ? ' · evidence on file' : ''}</span>
      </li>)}
    </ol>
  </details>;
}

function Result({ found }) {
  const [only, pick] = useState(null);
  const [all, showAll] = useState(false);
  const rows = only ? found.items.filter(i => i.group === only) : found.items;
  return <>
    <p className="text-muted-foreground">{found.from} through {found.through} UTC, by the day of the offer. Each attempt counts once, also when its delivery was repeated.</p>
    <div className="grid gap-3" style={{gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,240px),1fr))'}}>
      {GROUPS.map(([id,title,meaning]) => <Group key={id} id={id} title={title} meaning={meaning} group={found.groups[id]} floor={found.minKnown}/>)}
    </div>
    {found.unwatched > 0 && <p>{count(found.unwatched,'handoff')} left out: started as a run, which has its own checks, so late or on time is not known here.</p>}
    {found.undated > 0 && <p>{count(found.undated,'handoff')} left out: the time of the offer cannot be read, so the period is not known.</p>}
    <p className="text-muted-foreground">The groups may hold different work. A difference between them is not an effect of being late, and nothing here changes how work is handed over.</p>
    {found.count === 0 ? <p>No handoff was offered in these dates.</p> : <div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Which handoffs to list">
        {[[null,'All',found.count],...GROUPS.map(([id,title]) => [id,title,found.groups[id].count])].map(([id,title,n]) =>
          <button key={title} type="button" className={button + (only === id ? ' bg-accent' : '')} aria-pressed={only === id} disabled={!n}
            onClick={() => {pick(id); showAll(false);}}>{title} {n}</button>)}
      </div>
      <div className="mt-2">{(all ? rows : rows.slice(0,FIRST)).map((item,i) => <Handoff key={item.offeredAt + item.work + i} item={item}/>)}</div>
      {rows.length > FIRST && !all && <button type="button" className={button} onClick={() => showAll(true)}>Show all {rows.length}</button>}
    </div>}
  </>;
}

// ---- 4. The section ----------------------------------------------------------------------------------------------------
function Reading({ workspaceId, from, through }) {
  const [state, set] = useState(null);
  const [tries, again] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    set(null);
    wsFetch('/api/work-control/comparison?' + new URLSearchParams({from,through}),
      {signal, cache:'no-store', headers:{'X-Compose-Workspace-Id':workspaceId}}).then(async res => {
      if (!res.ok) throw Error('HTTP ' + res.status);
      const found = await res.json();
      if (found.configured === false) return {off:true};
      if (found.workspace !== workspaceId || found.from !== from || found.through !== through) throw Error('another reading');
      return {found};
    }).then(next => { if (!signal.aborted) set(next); }, () => { if (!signal.aborted) set({failed:true}); });
    return () => controller.abort();
  }, [workspaceId,from,through,tries]);
  if (!state) return <p role="status">Reading handoffs…</p>;
  if (state.off) return <p>Handoffs are not recorded in this workspace: work control is off.</p>;
  if (state.failed) return <p role="alert">The handoffs could not be read. This does not mean there are none.{' '}
    <button type="button" className={button} onClick={() => again(n => n+1)}>Retry</button></p>;
  return <Result found={state.found}/>;
}

export default function HandoffComparison() {
  const {workspace} = useWorkspace();
  const [open, toggle] = useState(false);
  const [from, start] = useState(() => day(Date.now()-29*86400000));
  const [through, end] = useState(() => day(Date.now()));
  // The journal is read on this computer only.
  if (isRemoteMode() || !workspace?.id) return null;
  return <section data-visual="panel" aria-label="Compare handoffs" className="min-w-0 space-y-3 rounded-lg border border-border bg-card p-3 text-xs [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" className="text-sm font-semibold hover:underline" aria-expanded={open} onClick={() => toggle(!open)}>
        Compare handoffs <span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      {open ? <ExpandVisual name="Compare handoffs"/> : <span className="text-muted-foreground">On time, late and recovered over the same dates</span>}
    </div>
    {open && <>
      <div className="flex flex-wrap gap-3">
        <label>From<input className={input} type="date" value={from} onChange={e => start(e.target.value)}/></label>
        <label>Through<input className={input} type="date" value={through} onChange={e => end(e.target.value)}/></label>
      </div>
      {!from || !through || from > through ? <p role="alert">Choose a valid date range.</p> :
        <Reading key={workspace.id} workspaceId={workspace.id} from={from} through={through}/>}
    </>}
  </section>;
}
