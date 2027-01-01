/**
 * SkylineLook.jsx — the rhythm look (COMP-PLAN-LOOK-1): one block per unit-day at its hour, landed and moving stacked up
 * from the line, waits hanging below; a stuck strip (bar = time stuck); a box for blocks with no time on the axis.
 */
import { ReplayInterval } from '../../../../overview/activity/ReplayInterval.jsx';
import { hourRange } from '../../../../../lib/flow-location.js';
import React, { useRef } from 'react';
import { LOOK_STATES, fmtAge } from '../lookData.js';
import { WorkNames, hourLabel } from './WorkNames.jsx';
import { skyBins, skyHours, stuckSorted } from './lookParts.js';
import { Group, Zone, useBox, blockLabel, linkAttr, NOTCH_PX } from './lookUi.jsx';

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The notched outline of an unlinked bar: a rectangle with its top-right corner cut (COMP-PLAN-LOOK-DAY-1). */
export function notchPath(x, y, w, h) {
  const n = Math.max(0, Math.min(NOTCH_PX, w / 2, h / 2));
  return `M${x} ${y}H${x + w - n}L${x + w} ${y + n}V${y + h}H${x}Z`;
}

/**
 * One block on the axis. COMP-PLAN-LOOK-DAY-1: crisp, square, solid; an unlinked block is full colour with a cut corner (no dashed
 * stroke, no fade, fix r1); a lookup-unavailable block keeps a dotted stroke; an ambiguous one is drawn with a double
 * outline (an inner second rect), as N5 asks.
 */
function Bar({ item, x, y, w, h, ui, opacity = 1, extra = '', rx = 0 }) {
  const onKey = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ui.open(item, e.currentTarget); } };
  const unlinked = item.linkState === 'unlinked';
  const dash = item.linkState === 'unknown' ? '0.6 1' : null;
  const amb = item.linkState === 'ambiguous';
  const common = {
    'data-testid': 'look-block', 'data-key': item.key, 'aria-pressed': ui.selected === item.key, 'data-linked': linkAttr(item),
    role: 'button', tabIndex: 0, 'aria-label': `${blockLabel(item)}${extra}`,
    fill: LOOK_STATES[item.state].color, fillOpacity: opacity,
    stroke: dash || amb ? 'currentColor' : 'none', strokeDasharray: dash ?? undefined, strokeWidth: dash || amb ? 0.8 : 0,
    className: 'cursor-pointer hover:stroke-foreground hover:[stroke-width:1] focus:outline-none focus-visible:stroke-sky-400 focus-visible:[stroke-width:2]',
    onClick: (e) => ui.open(item, e.currentTarget), onKeyDown: onKey,
    onMouseEnter: (e) => ui.hover(item, e.currentTarget), onMouseLeave: ui.unhover,
    onFocus: (e) => ui.hover(item, e.currentTarget), onBlur: ui.unhover,
  };
  if (unlinked) return <path d={notchPath(x, y, w, h)} {...common} />;
  const rect = <rect x={x} y={y} width={w} height={h} rx={rx} {...common} />;
  if (!amb || w < 6 || h < 6) return rect;
  return <g>{rect}<rect x={x + 2} y={y + 2} width={w - 4} height={h - 4} fill="none" stroke="currentColor" strokeWidth={0.6} pointerEvents="none" data-testid="ambiguous-inner" /></g>;
}

function axisLabel(k, hours, startDate) {
  const hr = k % 24;
  if (hours <= 24) return hr % 3 === 0 ? `${hr < 10 ? '0' : ''}${hr}h` : null;
  if (hr !== 0) return null;
  const d = new Date(Date.parse(`${startDate}T12:00:00Z`) + (k / 24) * 86_400_000);
  return `${WD[d.getUTCDay()]} ${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
}

function Sky({ bins, startDate, width, height, ui, intervals, inspect }) {
  const { hours, up, down } = bins;
  const cw = Math.max(3, Math.floor((width - 34) / hours));
  const bw = Math.max(2, cw - 1);
  const mu = Math.max(2, ...up.map((a) => a.length));
  const md = Math.max(1, ...down.map((a) => a.length));
  const bh = Math.max(2, Math.min(10, Math.floor((height - 24) / (mu + md)) - 1));
  const base = 4 + mu * (bh + 1) + 2;
  const H = base + md * (bh + 1) + 36;
  // fix r1 (review MEDIUM 1): never narrower than its grid, so on a narrow window the parent scrolls instead of clipping days.
  const W = Math.max(width, 34 + hours * cw);
  return (
    <svg width={W} height={H} className="text-foreground" shapeRendering="crispEdges" data-testid="skyline-svg" aria-label="Skyline, one block per unit per day at its hour">
      {intervals.map((hour, k) => (
        <rect key={k} x={30 + k * cw} y={H - 32} width={bw} height={16} rx={1.5}
          className="cursor-pointer hover:fill-sky-400 focus-visible:stroke-foreground"
          fill={hour.status === 'unobserved' ? 'transparent' : 'currentColor'}
          fillOpacity={hour.items.length ? 0.32 : 0.07} role="button" tabIndex={-1}
          aria-label={'Inspect ' + hourLabel(hour)} onClick={() => inspect(k)}>
          <title>{hourLabel(hour)}</title>
        </rect>
      ))}
      {up.map((col, k) => col.map((i, n) => <Bar key={i.key} item={i} ui={ui} x={30 + k * cw} y={base - (n + 1) * (bh + 1)} w={bw} h={bh} />))}
      {down.map((col, k) => col.map((i, n) => <Bar key={i.key} item={i} ui={ui} x={30 + k * cw} y={base + 2 + n * (bh + 1)} w={bw} h={bh} opacity={0.85} />))}
      {Array.from({ length: hours }, (_, k) => {
        const t = axisLabel(k, hours, startDate);
        return t ? <text key={k} x={30 + k * cw} y={H - 3} className="fill-muted-foreground text-[10px]">{t}</text> : null;
      })}
      {hours > 24 && Array.from({ length: hours / 24 - 1 }, (_, d) => (
        <line key={d} x1={30 + (d + 1) * 24 * cw - 1} x2={30 + (d + 1) * 24 * cw - 1} y1={4} y2={H - 12} className="stroke-border" />
      ))}
      <line x1={28} x2={30 + hours * cw} y1={base + 1} y2={base + 1} className="stroke-muted-foreground" />
    </svg>
  );
}

function StuckStrip({ items, data, height, ui, label, past }) {
  if (past) return <Zone title="Stuck" count="unknown" testId="skyline-stuck" className="w-[230px] shrink-0 monitor-stuck" />;
  const st = stuckSorted(items, data);
  const mx = Math.max(60, ...st.map((s) => s.age ?? 0));
  const bh = Math.max(4, Math.min(12, Math.floor((height - 30) / Math.max(st.length, 1)) - 2));
  return (
    <Zone title={label} count={st.length} sub="bar = time stuck" testId="skyline-stuck" className="w-[230px] shrink-0 monitor-stuck">
      <svg width={210} height={st.length * (bh + 2) + 4} className="text-foreground" shapeRendering="crispEdges">
        {st.map(({ item, age }, n) => (
          <Bar key={item.key} item={item} ui={ui} x={0} y={n * (bh + 2)} w={age == null ? 210 : Math.max(4, Math.round((210 * age) / mx))} h={bh} rx={2} opacity={age == null ? 0.35 : 0.8} extra={`, stuck ${fmtAge(age)}`} />
        ))}
      </svg>
      {!st.length && <div className="text-[11px] text-muted-foreground">nothing stuck</div>}
    </Zone>
  );
}

const LEGEND = [['landed', 'up'], ['running', 'up'], ['worked', 'up'], ['queued', 'down'], ['waiting', 'down'], ['unknown', 'down'], ['unstarted', 'down']];

export default function SkylineLook({ data, day, items, ui }) {
  const ref = useRef(null);
  const box = useBox(ref);
  const week = day === 'week';
  const startDate = week ? data.days[0].date : day;
  const [picked, chooseHour] = React.useState(() => new URLSearchParams(window.location.search).get('liveHour') || '');
  const setPicked = value => {
    chooseHour(value);
    const here = new URL(window.location.href);
    if (!['day', 'ops'].includes(here.searchParams.get('view'))) return;
    if (value) here.searchParams.set('liveHour', value);
    else here.searchParams.delete('liveHour');
    window.history.replaceState(window.history.state, '', here);
  };
  const picker = useRef(null);
  const bins = skyBins(items, { startDate, hours: 24 * (week ? data.days.length : 1), offsetMin: data.offsetMin });
  const intervals = skyHours(bins, startDate, data);
  const hour = intervals.find(h => h.date + h.start === picked);
  const inspect = k => {
    setPicked(intervals[k].date + intervals[k].start);
    picker.current?.focus();
  };
  return (
    <div className="h-full min-h-0 flex flex-col" data-testid="look-sky">
      <div className="flex flex-wrap items-center gap-2 mb-1 text-xs">
        <select ref={picker} aria-label="Inspect an hour" value={hour ? picked : ''} onChange={e => setPicked(e.target.value)}
          className="max-w-full min-w-0 rounded border border-border px-1 py-1 bg-background">
          <option value="">Inspect an hour · local time</option>
          {intervals.map(h => <option key={h.date + h.start} value={h.date + h.start}>{hourLabel(h)}</option>)}
        </select>
        {hour && hour.status !== 'unobserved' && <ReplayInterval origin="Skyline" {...hourRange(hour, data.offsetMin)}>
          Replay hour
        </ReplayInterval>}
        {hour && <button type="button" className="text-sky-500 shrink-0" onClick={() => { setPicked(''); picker.current?.focus(); }}>All hours</button>}
      </div>
      {hour && <div className="flex-1 min-h-0 flex flex-col">
        <p role="status" className="text-xs mb-1">{hourLabel(hour)} · local time{data.incomplete && ' · partial lane coverage'}</p>
        {hour.status === 'unobserved' && !hour.items.length
          ? <p className="text-xs">This hour is beyond the last reading.</p>
          : <WorkNames items={hour.items} data={data} ui={ui} />}
      </div>}
      <div hidden={!!hour} className={hour ? 'hidden' : 'flex flex-col flex-1 min-h-0'}>
      <div className="text-[11px] text-muted-foreground mb-1 shrink-0">
        {LEGEND.map(([s, side]) => <span key={s} className="mr-2"><i className="inline-block w-2 h-2 mr-1 align-middle" style={{ background: LOOK_STATES[s].color }} />{LOOK_STATES[s].label} ({side})</span>)}
        · one block per unit-day at its last stamp
      </div>
      <div className="flex-1 min-h-0 flex gap-2">
        <div ref={ref} className="flex-1 min-w-0 min-h-0 overflow-auto">
          <Sky bins={bins} intervals={intervals} inspect={inspect} startDate={startDate} width={Math.max(300, box.w - 8)} height={Math.max(160, box.h - 70)} ui={ui} />
          {bins.noTime.length > 0 && (
            <div className="mt-1" data-testid="skyline-notime">
              <Group label="no event time on this axis (still open with no stamp here; the last stamp is in the tip), not drawn by hour:" items={bins.noTime} size={9} ui={ui} />
            </div>
          )}
        </div>
        <StuckStrip items={items} data={data} height={box.h} ui={ui} label={week ? 'Stuck today' : 'Stuck'} past={!week && day !== data.days.at(-1)?.date} />
      </div>
      </div>
    </div>
  );
}
