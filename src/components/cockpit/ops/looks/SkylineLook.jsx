/**
 * SkylineLook.jsx — the rhythm look (COMP-PLAN-LOOK-1): one block per unit-day at its hour, landed and moving stacked up
 * from the line, waits hanging below; a stuck strip (bar = time stuck); a box for blocks with no time on the axis.
 */
import React, { useRef } from 'react';
import { LOOK_STATES, fmtAge } from '../lookData.js';
import { skyBins, stuckSorted } from './lookParts.js';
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
    'data-testid': 'look-block', 'data-key': item.key, 'data-linked': linkAttr(item),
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

function Sky({ bins, startDate, width, height, ui }) {
  const { hours, up, down } = bins;
  const cw = Math.max(3, Math.floor((width - 34) / hours));
  const bw = Math.max(2, cw - 1);
  const mu = Math.max(2, ...up.map((a) => a.length));
  const md = Math.max(1, ...down.map((a) => a.length));
  const bh = Math.max(2, Math.min(10, Math.floor((height - 24) / (mu + md)) - 1));
  const base = 4 + mu * (bh + 1) + 2;
  const H = base + md * (bh + 1) + 16;
  // fix r1 (review MEDIUM 1): never narrower than its grid, so on a narrow window the parent scrolls instead of clipping days.
  const W = Math.max(width, 34 + hours * cw);
  return (
    <svg width={W} height={H} className="text-foreground" shapeRendering="crispEdges" data-testid="skyline-svg" aria-label="Skyline, one block per unit at its hour">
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

function StuckStrip({ items, data, height, ui, label }) {
  const st = stuckSorted(items, data);
  const mx = Math.max(60, ...st.map((s) => s.age ?? 0));
  const bh = Math.max(4, Math.min(12, Math.floor((height - 30) / Math.max(st.length, 1)) - 2));
  return (
    <Zone title={label} count={st.length} sub="bar = time stuck" testId="skyline-stuck" className="w-[230px] shrink-0">
      <svg width={210} height={st.length * (bh + 2) + 4} className="text-foreground" shapeRendering="crispEdges">
        {st.map(({ item, age }, n) => (
          <Bar key={item.key} item={item} ui={ui} x={0} y={n * (bh + 2)} w={age == null ? 210 : Math.max(4, Math.round((210 * age) / mx))} h={bh} rx={2} opacity={age == null ? 0.35 : 0.8} extra={`, stuck ${fmtAge(age)}`} />
        ))}
      </svg>
      {!st.length && <div className="text-[11px] text-muted-foreground">nothing stuck</div>}
    </Zone>
  );
}

const LEGEND = [['landed', 'up'], ['running', 'up'], ['worked', 'up'], ['queued', 'down'], ['waiting', 'down'], ['unknown', 'down']];

export default function SkylineLook({ data, day, items, ui }) {
  const ref = useRef(null);
  const box = useBox(ref);
  const week = day === 'week';
  const startDate = week ? data.days[0].date : day;
  const bins = skyBins(items, { startDate, hours: 24 * (week ? data.days.length : 1), offsetMin: data.offsetMin });
  return (
    <div className="h-full min-h-0 flex flex-col" data-testid="look-sky">
      <div className="text-[11px] text-muted-foreground mb-1 shrink-0">
        {LEGEND.map(([s, side]) => <span key={s} className="mr-2"><i className="inline-block w-2 h-2 mr-1 align-middle" style={{ background: LOOK_STATES[s].color }} />{LOOK_STATES[s].label} ({side})</span>)}
        · one block per unit-day at its last stamp
      </div>
      <div className="flex-1 min-h-0 flex gap-2">
        <div ref={ref} className="flex-1 min-w-0 min-h-0 overflow-auto">
          <Sky bins={bins} startDate={startDate} width={Math.max(300, box.w - 8)} height={Math.max(160, box.h - 70)} ui={ui} />
          {bins.noTime.length > 0 && (
            <div className="mt-1" data-testid="skyline-notime">
              <Group label="no event time on this axis (still open with no stamp here; the last stamp is in the tip), not drawn by hour:" items={bins.noTime} size={9} ui={ui} />
            </div>
          )}
        </div>
        <StuckStrip items={items} data={data} height={box.h} ui={ui} label={week ? 'Stuck at some point' : 'Stuck'} />
      </div>
    </div>
  );
}
