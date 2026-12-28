import React, { useEffect, useRef, useState } from 'react';
import { wsFetch } from '../../../lib/wsFetch.js';
import { BUCKETS } from '../processLogic.js';
import { ItemMeasures } from './LaneMeasures.jsx';
import useKeptFilter from '../../../lib/useKeptFilter.js';

const RULE = {
  'U-e': 'Invalid or reversed time', 'U-d': 'Missing author finish',
  'U-a': 'Missing start', 'U-b': 'Missing finish', 'U-c': 'Missing fix history',
};
const STAGE = { unit:'Ready to landed', author:'Authoring', review:'Review', gate:'Gate', fix:'Fix', owner:'Owner wait' };
const REASON = {
  missingBoth:'Missing both boundaries', missingStart:'Missing start', missingEnd:'Missing finish',
  invalid:'Unreadable time', reversed:'Finish precedes start', legacy:'Fix recorded without a timed run',
};
const stamp = ms => Number.isFinite(ms) ? new Date(ms).toISOString().replace('T',' ').replace(/\.000Z$/, 'Z') : '—';
const minutes = n => n > 0 && n < 0.1 ? '<0.1' : String(Math.round(n * 10) / 10);

function Observation({ row }) {
  const { issue } = row;
  return (
    <li className="border-t border-border py-2">
      <div className="flex flex-wrap justify-between gap-x-3">
        <strong>{row.id ?? 'No unit ID'}</strong>
        <span className="text-muted-foreground">{row.source}</span>
      </div>
      {issue ? (
        <>
          <span className="font-medium text-foreground">
            {STAGE[issue.stage]}{issue.index != null && ' #' + (issue.index + 1)} · {REASON[issue.reason]}
          </span>
          {issue.reason !== 'legacy' && <div className="font-mono text-[11px] text-muted-foreground">
            Start {stamp(issue.start)} · Finish {stamp(issue.end)}
          </div>}
        </>
      ) : (
        <>
          <div className="font-mono text-[11px] text-muted-foreground">Ready {stamp(row.ready)} · Landed {stamp(row.landed)}</div>
          <div className="flex flex-wrap gap-x-3">
            {BUCKETS.map(([id,title]) => <span key={id}>{title} <b>{minutes(row.minutes[id])}</b> min</span>)}
          </div>
        </>
      )}
      <ItemMeasures measures={row.measures}/>
    </li>
  );
}

export default function TimeEvidence({ lane, reading, stale, from, through, kind }) {
  const { revision, timeSplit: split, warnings } = reading;
  const start = split.unknown ? 'unknown' : 'all';
  const [chosen, select] = useKeptFilter(['time evidence', 'rows', lane], start);
  const [query, search] = useKeptFilter(['time evidence', 'unit', lane]);
  // A kept rule that no row of this reading has is not offered below, so it does not count as chosen.
  const filter = RULE[chosen] && !split.byRule[chosen] ? start : chosen;
  const [page, turn] = useState(1);
  const [retry, refresh] = useState(0);
  const status = useRef(null);
  const [result, show] = useState(null);
  const params = new URLSearchParams({lane, revision, filter, page, q:query, ...(from && {from, through, ...(kind && {kind})})}).toString();
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      show({params, error:'The time reading took too long.'});
    }, 15000);
    async function load() {
      const res = await wsFetch('/api/process/evidence?' + params, {signal:controller.signal});
      if (res.status === 409) throw Error('The time reading changed. Wait for the chart to refresh.');
      if (!res.ok) throw Error('Evidence unavailable. Check the stamp source.');
      const data = await res.json();
      if (data.lane !== lane || data.revision !== revision || data.page !== page || !Array.isArray(data.rows)
          || data.window?.from !== from || data.window?.through !== through
          || (data.window?.kind ?? undefined) !== (kind ?? undefined))
        throw Error('Evidence does not match this lane reading.');
      if (!controller.signal.aborted) show({params, data});
    }
    load().catch(e => {
      if (!controller.signal.aborted) show({params, error:e.message});
    }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [params, lane, revision, page, retry, from, through, kind]);
  const { data, error } = result?.params === params ? result : {};
  function move(next) {
    status.current?.focus();
    turn(next);
  }
  const filters = [
    ['all','All observations',reading.value.rows], ['known','Included',split.known],
    ['unknown','Unknown time',split.unknown], ['outside','Outside the split',split.outside],
    ...Object.entries(RULE).filter(([id]) => split.byRule[id]).map(([id,text]) => [id,text,split.byRule[id]]),
  ];
  return (
    <section className="time-evidence rounded-md bg-muted/40 p-3 text-xs" aria-label={lane + ' time evidence'}>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
        <strong>{lane} · Time evidence</strong>
        {data && <span className="text-muted-foreground">{stale || data.stale ? 'Cached reading' : 'Read'} · {stamp(data.ts)}</span>}
      </div>
      <p className="mb-2 text-muted-foreground">Only included observations contribute minutes. Each excluded row shows its first matching rule. Times are UTC.</p>
      {warnings?.map((text, i) => <p key={i} className="mb-1 font-medium">{text}</p>)}
      <form className="flex flex-wrap gap-2" onSubmit={e => {
        e.preventDefault();
        search(e.currentTarget.elements.unit.value.trim());
        turn(1);
      }}>
        <select aria-label="Time evidence filter" value={filter} onChange={e => { select(e.target.value); turn(1); }}>
          {filters.map(([key,name,count]) => <option key={key} value={key}>{name} ({count})</option>)}
        </select>
        <input type="search" name="unit" defaultValue={query} aria-label="Unit ID" maxLength={160} placeholder="Find a unit" />
        <button type="submit">Find</button>
        {query && <button type="button" onClick={e => {e.currentTarget.form.elements.unit.value = ''; search(''); turn(1);}}>Clear</button>}
      </form>
      <div tabIndex={-1} ref={status}>
      {error ? <p role="alert">{error} <button onClick={() => {show(null); refresh(n=>n+1);}}>Check again</button></p>
        : !data ? <p role="status">Reading observations…</p> : <>
          <div className="my-2 flex flex-wrap items-center gap-2">
            <span role="status" className="mr-auto">
              {data.total ? ((page - 1) * data.size + 1) + '–' + ((page - 1) * data.size + data.rows.length) + ' of ' + data.total : 'No matches'}
              {query && ' for “' + query + '”'}
            </span>
            {data.total > data.size && <>
              <button disabled={page === 1} onClick={() => move(page-1)}>Previous</button>
              <button disabled={page * data.size >= data.total} onClick={() => move(page+1)}>Next</button>
            </>}
          </div>
          <ul>{data.rows.map((row, i) => <Observation key={i} row={row} />)}</ul>
        </>}
      </div>
    </section>
  );
}
