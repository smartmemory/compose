import React, { useState } from 'react';
import LessonRun from './LessonRun.jsx';

// Compare equal numbers of dated results for the same step, on the same
// revision. Don't split simultaneous observations across periods.
// `floor`: how many known results each side needs before a difference is said, as Stratum says it for its own comparison.
export const FLOOR = 5;
export function outcomeWindows(rows, floor = FLOOR) {
  const byStep = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.revisionId, row.stepId]);
    if (!byStep.has(key)) byStep.set(key, []);
    byStep.get(key).push(row);
  }
  return [...byStep.values()].map(group => {
    const known = group.filter(r => r.outcome !== 'unknown' && Number.isFinite(Date.parse(r.at)))
      .sort((a,b) => Date.parse(a.at) - Date.parse(b.at));
    const half = Math.floor(known.length / 2);
    const result = { step:group[0].stepId, excluded:group.length - known.length, known:known.length };
    if (!half) return result;
    const left = known.slice(0, half);
    const right = known.slice(-half);
    if (Date.parse(left.at(-1).at) >= Date.parse(right[0].at)) return result;
    const rate = list => 100 * list.filter(r => r.outcome === 'held').length / list.length;
    return { ...result, left, right, middle:known.length % 2, delta:rate(right) - rate(left), tooFew:half < floor };
  });
}

function Period({ label, rows }) {
  const count = rows.filter(r => r.outcome === 'held').length;
  const rate = 100 * count / rows.length;
  return <div className="min-w-0 space-y-1">
    <strong>{label} · {count}/{rows.length} succeeded</strong>
    <div className="h-2 rounded bg-muted overflow-hidden" aria-hidden="true">
      <div className="h-full bg-primary" style={{width:rate + '%'}}/>
    </div>
    <ol>{rows.map(r => <li key={r.runId} className="border-t border-border py-1">
      <time dateTime={r.at}>{new Date(r.at).toLocaleString('en-US')}</time>
      <div>{r.outcome === 'held' ? 'Succeeded' : 'Failure recurred'}</div>
      <code>{r.runId}</code> <LessonRun runId={r.runId} stepId={r.stepId}/>
    </li>)}</ol>
  </div>;
}

export default function OutcomeTrend({ rows, floor = FLOOR }) {
  const [open, toggle] = useState(false);
  const groups = outcomeWindows(rows, floor);
  return <details onToggle={e => toggle(e.currentTarget.open)} className="rounded border border-border p-2">
    <summary className="cursor-pointer font-medium">Step success over time</summary>
    {open && <div className="mt-2 space-y-3">
      <p>Earlier and later results after the same guidance offer. This compares outcomes only. Use of the guidance is unconfirmed.</p>
      {groups.map(g => <section key={g.step} aria-label={'Trend for ' + g.step}>
        <h6 className="font-semibold">{g.step} · {g.known} dated results · {g.excluded} unknown or undated</h6>
        {g.left ? <>
          <p>{g.tooFew ? `Too few to compare. Each side needs at least ${floor} runs with a known result.`
            : `${g.delta > 0 ? '+' : ''}${Number(g.delta.toFixed(1))} percentage points`}
            {g.middle ? ' · One middle result excluded to keep group sizes equal' : ''}</p>
          <div className="mt-2 grid gap-3" style={{gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 210px),1fr))'}}>
            <Period label="Earlier" rows={g.left}/><Period label="Later" rows={g.right}/>
          </div>
        </> : <p>Need two groups separated in time.</p>}
      </section>)}
    </div>}
  </details>;
}
