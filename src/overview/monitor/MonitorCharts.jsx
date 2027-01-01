// One shared time grid for the skyline, trend, calendar, board and lane cells.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { kinds, labels } from './profile.js';

const color = i => 'var(--m' + i + ')';
const mixText = row => row.mix.map((v, i) => labels[i] + ' ' + v).join(', ');
const count = row => row.events.length;
const active = (b, s) => s.from != null && b.from < s.until && b.until > s.from;

// One tab stop per timeline, including the heatmap. The arrow keys
// reach quiet periods as well as periods that have events.
export function moveTimelineFocus(event) {
  const root = event.currentTarget;
  const row = [...root.querySelectorAll('button')];
  const i = row.indexOf(event.target);
  const n = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: row.length - 1 }[event.key];
  if (i < 0 || !row[n]) return;
  event.preventDefault();
  row[n].focus();
}

function Stack({ bucket, max }) {
  return <span className="mon-stack" aria-hidden="true" style={{ height: (count(bucket) / max) * 100 + '%' }}>
    {bucket.mix.map((value, i) => value ? <i key={i} style={{ flex: value, background: color(i) }} /> : null)}
  </span>;
}

function Lines({ buckets }) {
  const high = Math.max(1, ...buckets.flatMap(b => b.mix));
  const points = buckets.map((bucket, i) => ({ ...bucket, x: (i + 0.5) * 100 / buckets.length }));
  return <svg className="mon-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    {kinds.map((kind, i) => buckets.some(b => b.mix[i] > 0) && <polyline key={kind} fill="none" stroke={color(i)}
      strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke"
      points={points.map(b => b.x + ',' + (98 - 94 * b.mix[i] / high)).join(' ')} />)}
  </svg>;
}

// Move only the chart, never the document. A phone initially shows the
// selection, or the most recent interval in the reading. Panning keeps the filter.
function useTimelineWindow(buckets, focus, mode) {
  const frame = useRef(null);
  const [span, setSpan] = useState(null);
  const first = buckets[0].from, size = buckets.length;
  useLayoutEffect(() => {
    const el = frame.current;
    const update = () => {
      const { scrollWidth, clientWidth, scrollLeft } = el;
      if (!clientWidth || scrollWidth <= clientWidth + 1) return setSpan(null);
      const width = scrollWidth / size;
      // Include only ticks whose centers are visible, not a sliver of the adjacent bar.
      const start = Math.min(size - 1, Math.max(0, Math.ceil(scrollLeft / width - .5)));
      const end = Math.min(size - 1, Math.floor((scrollLeft + clientWidth) / width - .5));
      setSpan({ start, end, earlier: scrollLeft > 1, later: scrollLeft + clientWidth < scrollWidth - 1 });
    };
    const reveal = () => {
      const width = el.scrollWidth / size;
      if (focus * width < el.scrollLeft) el.scrollLeft = focus * width;
      else if ((focus + 1) * width > el.scrollLeft + el.clientWidth) {
        el.scrollLeft = (focus + 1) * width - el.clientWidth;
      }
      update();
    };
    reveal();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(reveal) : null;
    observer?.observe(el);
    el.addEventListener('scroll', update, { passive: true });
    return () => { el.removeEventListener('scroll', update); observer?.disconnect(); };
  }, [first, size, focus, mode]);
  const shift = direction => { frame.current.scrollLeft += direction * frame.current.clientWidth; };
  const pager = span && buckets[span.end] && <div className="mon-pager">
    <button type="button" aria-label="Show earlier intervals" disabled={!span.earlier} onClick={() => shift(-1)}><ChevronLeft /></button>
    <span>{buckets[span.start].label} – {buckets[span.end].label}</span>
    <button type="button" aria-label="Show later intervals" disabled={!span.later} onClick={() => shift(1)}><ChevronRight /></button>
  </div>;
  return { frame, pager };
}

export function TimeGrid({ result, selection, select, asOf }) {
  const { buckets } = result;
  const max = Math.max(1, ...buckets.map(count));
  const mode = selection.chart ?? 'skyline';
  const calendar = mode === 'calendar';
  const at = selection.from ?? asOf;
  const match = buckets.findIndex(b => at < b.until);
  const focus = match < 0 ? buckets.length - 1 : match;
  const { frame, pager } = useTimelineWindow(buckets, focus, mode);
  const trend = mode === 'trend';
  return <>{pager}<div ref={frame} className={'mon-grid-wrap ' + mode}>
    <div className="mon-grid" role="group" aria-label="Time intervals" onKeyDown={moveTimelineFocus} style={{ '--periods': buckets.length }}>
      {trend && <Lines buckets={buckets} />}
      {buckets.map((b, i) => {
        const text = b.title + ' · ' + count(b) + ' events · ' + mixText(b);
        return <button type="button" key={b.from} className="mon-bin" data-focus={'monitor-' + b.from}
          aria-pressed={active(b, selection)} aria-label={text} title={text} tabIndex={i === focus ? 0 : -1}
          onClick={e => select(b, selection.lane, e.shiftKey)}>
          <b>{count(b)}</b>
          {!trend && <span className="mon-column"><Stack bucket={b} max={max} /></span>}
          <span className="mon-tick">{calendar || buckets.length <= 14 || i === buckets.length - 1 || i % 2 === 0 ? b.label : ''}</span>
        </button>;
      })}
    </div>
  </div></>;
}

export function LaneGrid({ result, selection, change, select }) {
  const high = Math.max(1, ...result.lanes.map(l => Math.max(0, ...l.buckets.map(count))));
  if (!result.lanes.length) return null;
  const focus = Math.max(0, result.buckets.findIndex(b => active(b, selection)));
  return <div className="mon-lanes" role="group" aria-label="Activity by lane">
    <div><strong>By lane</strong><span>Period · events</span></div>
    <div className="mon-lane-list">
      {result.lanes.map(l => <div className="mon-lane" key={l.name}>
        <button type="button" className="mon-lane-label" aria-pressed={selection.lane === l.name}
          title={l.name + ' · ' + mixText(l)} onClick={() => change({ lane: selection.lane === l.name ? null : l.name })}>
          <span>{l.name}</span>
          <span className="mon-ratio" aria-hidden="true">{l.mix.map((v, i) =>
            v ? <i key={i} style={{ flex: v, background: color(i) }} /> : null)}</span>
          <b>{count(l).toLocaleString('en-US')}</b>
        </button>
        <div className="mon-cells" role="group" aria-label={l.name + ' time intervals'} onKeyDown={moveTimelineFocus}>
          {l.buckets.map((b, i) => {
            const name = l.name + ' · ' + b.title + ' · ' + count(b) + ' events';
            const heat = count(b) ? 25 + Math.round(75 * Math.sqrt(count(b) / high)) : 0;
            return <button type="button" key={b.from} aria-pressed={selection.lane === l.name && active(b, selection)}
              title={name} aria-label={name} style={{ '--heat': heat + '%' }}
              tabIndex={i === focus ? 0 : -1} onClick={e => select(b, l.name, e.shiftKey)} />;
          })}
        </div>
      </div>)}
    </div>
  </div>;
}

// Board columns group the same individual records as the table, not one card per event.
export function StateBoard({ result, change, selection }) {
  const groups = new Map();
  for (const row of result.records) {
    const state = row.unit.state || 'Unreported';
    if (!groups.has(state)) groups.set(state, []);
    groups.get(state).push(row);
  }
  return <div className="mon-board" role="group" aria-label="Work by queue state">
    {!groups.size && <p>No records in this interval.</p>}
    {[...groups].map(([state, rows]) => <div key={state}>
      <strong>{state} · {rows.length}</strong>
      {rows.slice(0, 12).map(r => <button type="button" key={r.key} aria-pressed={selection.record === r.key}
        onClick={() => change({ record: r.key, page: Math.floor(result.records.indexOf(r) / 8) }, true)}>
        <b>{r.unit.title || r.unit.id}</b><small>{r.unit.lane} · {r.events.length} events</small>
      </button>)}
      {rows.length > 12 && <small>First 12 shown · all records below</small>}
    </div>)}
  </div>;
}
