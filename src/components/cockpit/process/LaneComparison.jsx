import React, { useEffect, useState } from 'react';
import { wsFetch } from '../../../lib/wsFetch.js';
import ExpandVisual from '../../ExpandVisual.jsx';
import { BUCKETS } from '../processLogic.js';
import TimeEvidence from './TimeEvidence.jsx';
import LaneMeasures, { KIND } from './LaneMeasures.jsx';

const day = ms => new Date(ms).toISOString().slice(0,10);
const format = new Intl.NumberFormat('en-US',{maximumFractionDigits:1});
const colors = ['#5398f7','#de9c39'];
const input = 'block max-w-full rounded border border-border bg-background px-2 py-1.5 text-foreground';
const button = input + ' hover:bg-accent disabled:opacity-50';

/** The kinds both lanes have in the period, the one with the most items on both sides first. Items nobody recorded a kind for are a
 *  group of their own at the end. "Other work" does not say what the work was, so it is never a kind in common. */
function sharedKinds(rows) {
  const [a, b] = rows.map(row => row.window.kinds);
  const least = id => Math.min(a[id], b[id]);
  return [...Object.keys(a).filter(id => id !== 'other' && b[id]).sort((x,y) => least(y)-least(x)),
    ...(rows.every(row => row.window.kindMissing) ? ['unknown'] : [])];
}
const kindsText = ({kinds, kindMissing}) => [...Object.entries(kinds).sort((a,b) => b[1]-a[1]).map(([id,n]) => KIND[id] + ' ' + n),
  ...(kindMissing ? [KIND.unknown + ' ' + kindMissing] : [])].join(' · ');

function Results({ pair, readings, from, through, stale, wanted, want }) {
  const [result, setResult] = useState(null);
  const [shared, setShared] = useState([]);
  const [inspect, select] = useState(null);
  const [retry, retryRead] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {controller.abort(); setResult({error:'Read timed out.'});}, 15000);
    const read = asked => Promise.all(pair.map(async (lane,i) => {
      const {revision} = readings[i];
      const params = new URLSearchParams({lane,revision,from,through,...(asked && {kind:asked})});
      const res = await wsFetch('/api/process/evidence?' + params, {signal:controller.signal});
      if (res.status === 409) throw Error('Readings changed. Wait for the lanes to refresh.');
      if (!res.ok) throw Error('Comparison unavailable. Check both lane sources.');
      const row = await res.json();
      if (row.lane !== lane || row.revision !== revision || row.window?.from !== from ||
        row.window.through !== through || row.window.kind !== asked || !row.window.timeSplit) throw Error('The date or lane did not match.');
      return row;
    }));
    (async () => {
      const whole = await read(null);
      const common = sharedKinds(whole);
      const kind = common.includes(wanted) ? wanted : common[0] ?? null;
      const rows = kind ? await read(kind) : whole;
      if (!controller.signal.aborted) { setShared(common); setResult({rows,kind}); }
    })().catch(e => {
      if (!controller.signal.aborted) setResult({error:e.message});
    }).finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); controller.abort(); };
    // The caller keys this component by both lanes, revisions and dates.
  }, [retry, wanted]);
  const choice = shared.length > 0 && <label className="block w-fit">Kind of work
    <select className={input} value={result?.kind ?? wanted ?? shared[0]} onChange={e => {setResult(null); select(null); want(e.target.value);}}>
      {shared.map(id => <option key={id} value={id}>{KIND[id]}</option>)}
    </select></label>;
  if (!result) return <>{choice}<p role="status">Reading both lanes…</p></>;
  if (result.error) return <p role="alert">{result.error} <button className={button}
    onClick={() => {setResult(null); retryRead(n => n+1);}}>Retry</button></p>;
  const {rows, kind} = result;
  const cached = stale || rows.some(row => row.stale);
  return <>
    {choice}
    {kind === 'unknown' && <p className="font-medium">Nobody recorded the kind of these items, so the lanes may not have done like work.</p>}
    <p className="text-muted-foreground">{cached ? 'Cached readings' : 'Readings'} · {from} through {through} UTC by landing date.
      {' '}Each row uses the same scale for both lanes. A dash means no included observations.</p>
    <div className="grid gap-3" style={{gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,240px),1fr))'}}>
      {rows.map(({lane,window:w,ts},i) => <div key={lane} className="rounded border border-border p-2">
        <h4 className="flex flex-wrap items-center justify-between gap-2">
          <strong className="text-sm"><span style={{color:colors[i]}}>{i ? 'B' : 'A'}</span> · {lane}</strong>
          <button type="button" className={button} aria-expanded={inspect === i}
            onClick={() => select(inspect === i ? null : i)}>{inspect === i ? 'Close' : 'Inspect'} {lane}</button>
        </h4>
        <p className="my-1">{w.timeSplit.known} of {w.count} included in range · {w.count ? Math.round(100*w.timeSplit.known/w.count)+'% coverage' : 'No landings'}</p>
        {w.count > w.timeSplit.known && <p className="mb-1 font-medium">{w.count-w.timeSplit.known} excluded in range. Inspect before comparing.</p>}
        {w.kindMissing + Object.keys(w.kinds).length > 0 && <p>All work in range: {kindsText(w)}</p>}
        <p className="text-muted-foreground">Across all dates · {w.undated} without a usable landing date</p>
        <p className="text-muted-foreground">Source read {new Date(ts).toLocaleString()}</p>
        {readings[i].warnings?.map((msg,k) => <p key={k}>{msg}</p>)}
      </div>)}
    </div>
    {!kind ? <p className="font-medium">These lanes have no work of the same kind in these dates, so nothing is compared.</p> : <>
    <h4 className="font-medium">Mean minutes per included observation</h4>
    <div className="grid gap-x-5 gap-y-3" style={{gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,290px),1fr))'}}>
      {BUCKETS.map(([id,label]) => {
        const values = rows.map(({window:{timeSplit:t}}) => t.known ? t.minutes[id] / t.known : null);
        const max = Math.max(...values);
        return <div key={id}>
          <strong>{label}</strong>
          {values.map((v,i) => <div key={i} className="flex items-center gap-2 tabular-nums">
            <span>{i ? 'B' : 'A'}</span>
            <span className="h-2 flex-1 rounded-sm bg-muted" aria-hidden="true">
              <span className="block h-full rounded-sm" style={{width:(max ? 100*v/max : 0)+'%',background:colors[i]}}/>
            </span>
            <span className="w-16 text-right">
              <span className="sr-only">{pair[i]} {label} </span>
              {v === null ? '–' : v > 0 && v < .1 ? '<0.1' : format.format(v)}
            </span>
          </div>)}
        </div>;
      })}
    </div>
    <p className="text-muted-foreground">Stages can overlap. Items of one kind can still differ in size. Repeated observations count separately.</p>
    <LaneMeasures rows={rows}/>
    </>}
    {inspect !== null && <TimeEvidence key={pair[inspect]} lane={pair[inspect]} stale={cached} from={from} through={through} kind={kind}
      reading={{...readings[inspect], timeSplit:rows[inspect].window.timeSplit, value:{rows:rows[inspect].window.count}}}/>}
  </>;
}

export default function LaneComparison({ stamps, order, stale, selected }) {
  const all = stamps?.value?.lanes ?? {};
  const names = (order ?? Object.keys(all)).filter(n => Object.hasOwn(all,n) && all[n]?.revision);
  const [choices, choose] = useState(null);
  const [open, toggle] = useState(false);
  const [from, start] = useState(() => day(Date.now()-29*86400000));
  const [through, end] = useState(() => day(Date.now()));
  const [kind, want] = useState(null);
  if (names.length < 2) return null;
  const first = names.includes(selected) ? selected : names[0];
  const pair = choices ?? [first,names.find(n => n !== first)];
  const valid = pair.every(n => names.includes(n)) && pair[0] !== pair[1];
  const readings = pair.map(n => all[n]);
  return <section data-visual="panel" aria-label="Compare lanes" className="min-w-0 space-y-3 rounded-lg border border-border bg-card p-3 text-xs [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" className="text-sm font-semibold hover:underline" aria-expanded={open}
        onClick={() => {if (!choices) choose(pair); toggle(!open);}}>
        Compare lanes <span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      {open ? <ExpandVisual name="Compare lanes"/> : <span className="text-muted-foreground">Time, quality, rework and gate over matching dates</span>}
    </div>
    {open && <>
      <div className="flex flex-wrap gap-3">
        {pair.map((name,i) => <label className="min-w-0" key={i}>Lane {i ? 'B' : 'A'}
          <select aria-label={i ? 'Lane B' : 'Lane A'} value={name} className={input} onChange={e => choose(pair.map((n,j) => i === j ? e.target.value : n))}>
            {!names.includes(name) && <option value={name}>{name} (unavailable)</option>}
            {names.map(n => <option key={n} value={n}>{n}</option>)}
          </select></label>)}
        <label>From<input className={input} type="date" value={from} onChange={e=>start(e.target.value)}/></label>
        <label>Through<input className={input} type="date" value={through} onChange={e=>end(e.target.value)}/></label>
      </div>
      {!valid ? <p role="alert">Choose two different, available lanes.</p> :
        !from || !through || from > through ? <p role="alert">Choose a valid date range.</p> :
        <Results key={JSON.stringify([pair,readings.map(r=>r.revision),from,through])}
          pair={pair} readings={readings} from={from} through={through} stale={stale || stamps.stale} wanted={kind} want={want}/>}
    </>}
  </section>;
}
