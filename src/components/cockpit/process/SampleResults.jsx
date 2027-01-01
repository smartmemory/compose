// Keep the whole denominator visible while inspecting an individual run.
import React, { useState } from 'react';
import { sampleCounts } from '../../../../lib/sample-counts.js';
import { stamp } from '../../../lib/lessonView.js';
import LessonRun from './LessonRun.jsx';

const outcomes = {held:'Succeeded', 'not-holding':'Failure recurred', unknown:'Result unknown'};

export default function SampleResults({sample,exclusions,onChange}) {
  const [limit,setLimit] = useState(20);
  const excluded = new Map(exclusions.map(e => [e.runId,e.reason]));
  const {rows,stepId,minKnown} = sample;
  const counts = sampleCounts(rows,exclusions);
  const included = rows.filter(row => !excluded.has(row.runId));
  const tooFew = [true,false].some(offered => sampleCounts(included.filter(row => row.offered === offered),[]).known < minKnown);
  return <>
    <div aria-live="polite" className="shrink-0 space-y-1 rounded-lg bg-muted/60 p-2.5 tabular-nums">
      <p className="font-medium">{counts.known} known of {counts.total} results · {counts.excluded} excluded · {counts.unknown} unknown</p>
      <div className="grid grid-cols-2 gap-4">
        <Breakdown label="Guidance offered" rows={included.filter(row => row.offered)} />
        <Breakdown label="No offer" rows={included.filter(row => !row.offered)} />
      </div>
      {tooFew && <p><strong>Too few to compare.</strong> Each side needs at least {minKnown} runs with a known result.</p>}
      <p className="text-muted-foreground">Use reported for {counts.used} of {counts.offered} offers. One result per run, including retries.</p>
    </div>
    <div className="min-h-[5rem] overflow-y-auto [scrollbar-gutter:stable]">
    <ul className="divide-y divide-border" aria-label="Original results">
      {rows.slice(0,limit).map(row => {
        const out = excluded.has(row.runId);
        return <li key={row.runId} className="space-y-1 py-2">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <strong>{out && 'Excluded · '}{outcomes[row.outcome]}</strong>
            {onChange && <label className="flex cursor-pointer items-center gap-1.5 py-1">
              <input type="checkbox" checked={out} onChange={e => onChange(row.runId,e.target.checked ? '' : null)} />
              Exclude<span className="sr-only"> run {row.runId}</span>
            </label>}
          </div>
          <p>{stamp(row.at)} · {!row.offered ? 'No offer' : row.reportedUse
            ? 'Use reported on attempt ' + row.reportedUse.attempt : 'Offered · use unknown'}</p>
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <code className="text-[11px]">{row.runId}</code><LessonRun runId={row.runId} stepId={stepId}/>
          </div>
          {out && (onChange ? <label className="block">Why exclude this run?
            <input className="mt-1 w-full rounded border border-border bg-background p-2 text-foreground"
              value={excluded.get(row.runId)} required maxLength={500} onChange={e => onChange(row.runId,e.target.value)}/>
          </label> : <p>Reason · {excluded.get(row.runId)}</p>)}
        </li>;
      })}
    </ul>
    {limit < rows.length && <button type="button" className="underline" onClick={() => setLimit(n => n + 20)}>Show more results</button>}
    </div>
  </>;
}

function Breakdown({rows,label}) {
  const {known,recurred} = sampleCounts(rows,[]);
  return <div>
    <p className="flex flex-wrap justify-between gap-x-2">
      <span className="text-muted-foreground">{label}</span><span className="font-medium">{known ? recurred + ' of ' + known + ' recurred' : 'No known results'}</span>
    </p>
    <div className="ro-track mt-1 bg-border" aria-hidden="true">
      {known > 0 && <><span className="ro-repeated" style={{ flexGrow:recurred }} />
        <span className="ro-passed" style={{ flexGrow:known-recurred }} /></>}
    </div>
  </div>;
}
