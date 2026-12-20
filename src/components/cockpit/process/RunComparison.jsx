import LessonRun from './LessonRun.jsx';
import React, { useRef, useState } from 'react';

const button = 'rounded-md border border-border px-3 py-2 hover:bg-accent';

function Side({ label, rows, color }) {
  const [id, choose] = useState('');
  const selected = rows.find(row => row.runId === id) ?? rows[0];
  return <div className="min-w-0 space-y-2 rounded-md border border-border p-2">
    <label className="block">
      <strong>{label} · {rows.length}</strong>
      {rows.length > 1 && <select value={selected.runId} onChange={e => choose(e.target.value)}
        className="block w-full mt-2 border border-border bg-background rounded p-1">
        {rows.map(row => <option key={row.runId} value={row.runId}>{row.runId}</option>)}
      </select>}
    </label>
    <div className={'h-1 rounded ' + color} />
    <code className="block break-all">{selected.runId}</code>
    <LessonRun runId={selected.runId} stepId={selected.stepId} />
    {selected.at ? <time dateTime={selected.at} className="block">{new Date(selected.at).toLocaleString('en-US')}</time>
      : <p>Result time unknown</p>}
  </div>;
}

// Parent passes all offers for ONE revision, newest first. Outcome filters
// belong to the result list and must not change the comparison population.
export default function RunComparison({ rows }) {
  const [step, select] = useState(null);
  const trigger = useRef(null);
  const steps = new Map();
  for (const row of rows) {
    if (!steps.has(row.stepId)) steps.set(row.stepId, {held:[], 'not-holding':[], unknown:[]});
    steps.get(row.stepId)[row.outcome].push(row);
  }
  const pairs = [...steps].filter(([,group]) => group.held.length && group['not-holding'].length);
  if (!pairs.length) return <p className="text-muted-foreground">Comparison needs a success and a recurrence at the same step in this revision.</p>;
  const group = steps.get(step);
  return <>
    <button type="button" className={button} ref={trigger} aria-expanded={!!group}
      onClick={() => select(group ? null : pairs[0][0])}>Compare runs</button>
    {group && <section role="group" aria-label={'Compare outcomes for ' + step}
      className="p-2 border border-border rounded-lg space-y-2 bg-muted/30">
      {pairs.length > 1 ? <label>Step <select value={step} onChange={e => select(e.target.value)}
        className="max-w-full border border-border bg-background p-1">
        {pairs.map(([key]) => <option key={key}>{key}</option>)}
      </select></label> : <strong>Step · {step}</strong>}
      <div key={step} className="grid gap-2" style={{gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 200px),1fr))'}}>
        <Side rows={group.held} color="bg-emerald-500" label="Step succeeded"/>
        <Side rows={group['not-holding']} color="bg-amber-500" label="Failure recurred"/>
      </div>
      <p>{group.unknown.length} unknown · excluded from the pair. Both runs received the same guidance offer.
        The records cannot confirm use or prove an effect.</p>
      <button type="button" className={button} onClick={() => {select(null);trigger.current?.focus();}}>Back to results</button>
    </section>}
  </>;
}
