import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useWorkspace } from '../../../contexts/WorkspaceContext.jsx';
import { wsFetch } from '../../../lib/wsFetch.js';
import { count, reading } from './LaneMeasures.jsx';
import { usePagePlace } from './usePagePlace.js';

/**
 * ModelComparisons — the results of comparing models on one problem, on a page of their own (COMP-ROOM-LEARNING,
 * LEARNING-21). Everything comes from `lib/experiment-comparison.js` through the comparisons route. The page reads: it
 * starts no comparison and has nothing that changes which model does which work.
 *
 * 1. The way there and back: useComparisonsPlace
 * 2. The words and figures
 * 3. One comparison
 * 4. The page
 */

// ---- 1. The way there and back -----------------------------------------------------------------------------------------
const PARAM = 'modelComparisons';
const PLACE = {
  read: search => (new URLSearchParams(search ?? '').has(PARAM) ? { open:true } : null),
  address: (search, place) => {
    const params = new URLSearchParams(search ?? '');
    params.delete(PARAM);
    if (place) params.set(PARAM, 'all');
    return '?' + params;
  },
  same: (a, b) => !a === !b,
  opener: view => view.querySelector('[data-comparisons]'),
};
/** `view` is the Process page's scroll container. */
export function useComparisonsPlace(view) {
  const { place, go, back } = usePagePlace(view, PLACE);
  return { open:!!place, back, go:useCallback(() => go({ open:true }), [go]) };
}

// ---- 2. The words and figures ------------------------------------------------------------------------------------------
const button = 'rounded-md border border-border px-3 py-1.5 font-medium hover:bg-accent disabled:opacity-60';
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits:1 });
const percent = v => Math.round(v * 100) + ' %';
const dollars = v => '$' + v.toFixed(v < 0.1 ? 3 : 2);
const duration = ms => (ms < 60_000 ? number.format(ms / 1000) + ' s' : number.format(ms / 60_000) + ' min');
const grouped = v => number.format(v);
const MEASURES = {
  accuracy: { title:'Quality: checks passed', of:percent, best:'highest' },
  testsPass: { title:'Quality: tests passed', of:grouped, best:'highest' },
  correctness: { title:'Quality: correctness as judged by a model', of:grouped, best:'highest' },
  cost: { title:'Cost per run', of:dollars, best:'lowest' },
  time: { title:'Time per run', of:duration, best:'shortest' },
  tokensIn: { title:'Tokens read per run', of:grouped, best:'fewest', note:'Providers do not count tokens the same way.' },
  tokensOut: { title:'Tokens written per run', of:grouped, best:'fewest', note:'Providers do not count tokens the same way.' },
};
const day = at => (at ? new Date(at).toLocaleDateString() : null);

function dates({ from, through, summaryOnly }) {
  if (!from && !through) return 'Date not recorded';
  if (summaryOnly) return 'Summary of ' + day(through);
  return day(from) === day(through) ? 'Run on ' + day(from) : 'Run from ' + day(from) + ' to ' + day(through);
}

/** Below the smallest sample the range is shown and no typical value. */
const figure = of => (m, floor) => {
  const range = m.least === m.most ? of(m.least) : of(m.least) + ' to ' + of(m.most);
  const missing = [m.none && m.none + ' not recorded', m.unreadable && m.unreadable + ' not usable'];
  return m.typical === null
    ? [range, [count(m.known, 'run'), 'too few for a typical value, ' + floor + ' needed', ...missing].filter(Boolean).join(' · ')]
    : ['typical ' + of(m.typical), ['from ' + range, count(m.known, 'run'), ...missing].filter(Boolean).join(' · ')];
};

// ---- 3. One comparison -------------------------------------------------------------------------------------------------
function Side({ side }) {
  const { runs, models, modelMissing } = side;
  const extra = [
    runs.notStarted && runs.notStarted + ' not started, the budget was used up',
    runs.timedOut && runs.timedOut + ' ran out of time',
  ].filter(Boolean);
  return <li className="min-w-0 rounded-md border border-border p-2">
    <strong>{side.label}</strong>
    {models.map(m => <div key={m.model + m.effort}>{m.model} · {m.effort ? 'effort ' + m.effort : 'effort not recorded'}{models.length > 1 || modelMissing ? ' · ' + count(m.runs, 'run') : ''}</div>)}
    {modelMissing > 0 && <div>{models.length ? 'Model not recorded in ' + count(modelMissing, 'run') : 'Model not recorded'}</div>}
    <div className="text-muted-foreground">{[runs.finished + ' of ' + count(runs.total, 'run') + ' finished', ...extra].join(' · ')}</div>
  </li>;
}

function Verdict({ found, words }) {
  if (!found.first) return <p className="text-muted-foreground">No side named: {found.none}.</p>;
  return <p>{found.first} has the {words.best} typical value in these runs.{found.overlap ? ' The ranges overlap, so single runs came out the other way round.' : ''}</p>;
}

function Comparison({ item, floor }) {
  const { problem, sides, readings } = item;
  return <article aria-label={'Comparison ' + item.name} className="min-w-0 space-y-3 rounded-lg border border-border bg-card p-3">
    <div>
      <h4 className="text-sm font-semibold">{item.name}</h4>
      <p>{problem.goal ?? (problem.kind ? 'Problem: ' + problem.kind : 'Problem not recorded')} · {problem.version ? 'version ' + problem.version : 'version not recorded'}</p>
      <p className="text-muted-foreground">{dates(item)}</p>
    </div>
    {item.summaryOnly && <p>Only the summary of these runs is left. A figure without its number of runs is not shown.</p>}
    {item.lost > 0 && <p>{count(item.lost, 'run')} started without a stored result. {item.lost === 1 ? 'It is' : 'They are'} not in the figures.</p>}
    <ul aria-label="Sides" className="grid gap-2" style={{ gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,200px),1fr))' }}>
      {sides.map(side => <Side key={side.label} side={side}/>)}
    </ul>
    <div className="grid gap-x-5 gap-y-4" style={{ gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,300px),1fr))' }}>
      {readings.map(found => {
        const words = MEASURES[found.id];
        return <div key={found.id} role="group" aria-label={words.title} className="min-w-0 space-y-1">
          <div className="font-medium">{words.title}</div>
          {sides.map(side => {
            const [value, note] = reading(figure(words.of), side.measures[found.id], floor);
            return <div key={side.label} className="flex flex-wrap gap-x-2">
              <span className="min-w-[7rem]">{side.label}</span>
              <strong className="tabular-nums">{value}</strong>
              {note && <span className="text-muted-foreground">{note}</span>}
            </div>;
          })}
          <Verdict found={found} words={words}/>
          {words.note && <p className="text-muted-foreground">{words.note}</p>}
        </div>;
      })}
    </div>
  </article>;
}

// ---- 4. The page -------------------------------------------------------------------------------------------------------
export function ComparisonsEntry({ onOpen }) {
  return <section aria-label="Model comparisons" className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-3 text-xs">
    <button type="button" data-comparisons="" className="text-sm font-semibold hover:underline" onClick={onOpen}>Model comparisons <span aria-hidden="true">→</span></button>
    <span className="text-muted-foreground">Models on the same problem: quality, cost, time and what is missing</span>
  </section>;
}

export default function ModelComparisons({ onBack }) {
  const { workspace, loading, error } = useWorkspace();
  const workspaceId = workspace?.id ?? null;
  const [state, set] = useState({ reading:true });
  const [tries, again] = useState(0);
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus({ preventScroll:true }); }, []);
  useEffect(() => {
    set({ reading:true });
    if (loading) return undefined;
    if (error || !workspaceId) { set({ failed:true }); return undefined; }
    const controller = new AbortController();
    const { signal } = controller;
    wsFetch('/api/process/comparisons', { signal, cache:'no-store', headers:{ 'X-Compose-Workspace-Id':workspaceId } }).then(async res => {
      if (!res.ok) throw Error('HTTP ' + res.status);
      const found = await res.json();
      if (found.workspaceId !== workspaceId || !Array.isArray(found.comparisons)) throw Error('another reading');
      return { found };
    }).then(next => { if (!signal.aborted) set(next); }, () => { if (!signal.aborted) set({ failed:true }); });
    return () => controller.abort();
  }, [workspaceId, loading, error, tries]);
  const { found } = state;
  return <section aria-label="Model comparisons" className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-3 text-xs [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" className={button} onClick={onBack} aria-label="Back to Process">← Back to Process</button>
      <button type="button" className={button} disabled={!!state.reading} onClick={() => again(n => n + 1)}>Read again</button>
    </div>
    <div>
      <h3 ref={heading} tabIndex={-1} className="text-sm font-semibold focus:outline-none">Model comparisons</h3>
      <p className="text-muted-foreground">Several models worked on the same problem, each more than once where the budget allowed. A figure here describes these runs only.
        Which model does which work is set elsewhere. Nothing on this page changes it.</p>
    </div>
    {state.reading && <p role="status">Reading the comparisons…</p>}
    {state.failed && <p role="alert">The comparisons could not be read. This does not mean there are none.</p>}
    {found && <>
      {found.unreadable > 0 && <p role="status">{count(found.unreadable, 'comparison')} in this project could not be read.</p>}
      {found.notRead > 0 && <p role="status">{count(found.notRead, 'more comparison')} not shown.</p>}
      {!found.comparisons.length && !found.unreadable && <p>No model comparison is stored in this project.</p>}
      {found.comparisons.map(item => <Comparison key={item.key} item={item} floor={found.minKnown}/>)}
    </>}
  </section>;
}
