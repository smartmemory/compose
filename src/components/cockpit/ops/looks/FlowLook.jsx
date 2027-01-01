/**
 * FlowLook.jsx — the compact look (COMP-PLAN-LOOK-1): every unit-day one square. One day = STUCK | MOVING by step |
 * LANDED by time of day. In the week, earlier columns show only recorded work and landings.
 */
import React, { useRef } from 'react';
import { LOOK_STATES, STUCK_STEPS, MOVE_STEPS, LIVE_ONLY_STEPS, UNSTARTED_STEPS, stuckAge, quietFor, historyZone } from '../lookData.js';
import { landBands, squareSize } from './lookParts.js';
import { Group, Zone, useBox } from './lookUi.jsx';

const byAge = (data) => (a, b) => (stuckAge(b, data) ?? -1) - (stuckAge(a, data) ?? -1);

function FlowDay({ items, data, day, isToday, size, ui }) {
  const stuck = items.filter((i) => i.zone === 'stuck');
  // fix r1 (review LOW 1): say what the empty column counts; old held units sit in the folded group below.
  const heldQuiet = quietFor(data, day).filter((i) => STUCK_STEPS.includes(i.state)).length;
  const unstarted = items.filter((i) => i.zone === 'unstarted');
  return (
    <div className="grid h-full min-h-0 gap-2" style={{ gridTemplateColumns: unstarted.length ? '1fr 2.2fr 1fr 1.3fr' : '1fr 2.2fr 1.3fr' }}>
      <Zone title="STUCK" count={isToday ? stuck.length : 'unknown'} testId="flow-zone-stuck">
        {STUCK_STEPS.map((s) => {
          const g = stuck.filter((i) => i.state === s).sort(byAge(data));
          return g.length ? <Group key={s} label={LOOK_STATES[s].label} items={g} size={size} ui={ui} /> : null;
        })}
        {isToday && !stuck.length && <div className="text-[11px] text-muted-foreground" data-testid="flow-stuck-empty">no stuck units in this day's active set{heldQuiet ? ` · ${heldQuiet} held in the group below` : ''}</div>}
      </Zone>
      <Zone title={isToday ? 'MOVING' : 'WORKED'} sub={isToday ? 'by step' : 'that day'} count={items.filter((i) => i.zone === 'moving').length} testId="flow-zone-moving">
        <div className="flex flex-wrap gap-x-3">
          {MOVE_STEPS.map((s) => {
            const g = items.filter((i) => i.zone === 'moving' && i.state === s);
            if (!g.length && !isToday && LIVE_ONLY_STEPS.includes(s)) {
              return (
                <div key={s} className="min-w-[120px] flex-1 mb-1.5" data-testid="flow-not-recorded">
                  <div className="text-[11px] text-muted-foreground">{LOOK_STATES[s].label} <b className="text-foreground">?</b></div>
                  <div className="text-[10px] text-muted-foreground">not recorded for past days</div>
                </div>
              );
            }
            return g.length ? <div key={s} className="min-w-[120px] flex-1"><Group label={LOOK_STATES[s].label} items={g} size={size} ui={ui} /></div> : null;
          })}
        </div>
        {!isToday && <div className="text-[11px] text-muted-foreground">Running, queued and waits are only known for today; on a past day a unit that moved without landing is &quot;worked, not landed&quot;.</div>}
      </Zone>
      {unstarted.length > 0 && (
        <Zone title="NOT STARTED" count={unstarted.length} testId="flow-zone-unstarted">
          {UNSTARTED_STEPS.map((s) => {
            const g = unstarted.filter((i) => i.state === s);
            return g.length ? <Group key={s} label={LOOK_STATES[s].label} items={g} size={size} ui={ui} /> : null;
          })}
        </Zone>
      )}
      <Zone title="LANDED" sub="by time of day" count={items.filter((i) => i.zone === 'landed').length} testId="flow-zone-landed">
        {landBands(items.filter((i) => i.state === 'landed'), data.offsetMin).map(([label, g]) => (
          <Group key={label} label={label} items={g} size={size} ui={ui} />
        ))}
      </Zone>
    </div>
  );
}

function FlowWeek({ data, size, ui }) {
  return (
    <div className="grid h-full min-h-0 gap-1.5" style={{ gridTemplateColumns: `repeat(${data.days.length}, minmax(0, 1fr))` }}>
      {data.days.map((d) => (
        <Zone key={d.date} title={d.label} count={d.items.length} testId="flow-week-day" className={d.isToday ? 'border-sky-500/60' : ''}>
          {(d.isToday ? ['stuck', 'moving', 'worked', 'landed'] : ['worked', 'landed']).map((z) => (
            <Group key={z} label={z} items={d.items.filter((i) => historyZone(i) === z)} size={size} ui={ui} />
          ))}
          {d.items.some((i) => historyZone(i) === 'unstarted') && (
            <Group label="not started" items={d.items.filter((i) => historyZone(i) === 'unstarted')} size={size} ui={ui} />
          )}
        </Zone>
      ))}
    </div>
  );
}

export default function FlowLook({ data, day, items, ui }) {
  const ref = useRef(null);
  const box = useBox(ref);
  const week = day === 'week';
  const most = week ? Math.max(1, ...data.days.map((d) => d.items.length)) : items.length;
  const area = week ? (box.w / data.days.length) * (box.h - 60) * 0.7 : box.w * (box.h - 40) * 0.4;
  const size = squareSize(most, area);
  const isToday = !week && data.days.find((d) => d.date === day)?.isToday;
  return (
    <div ref={ref} className="h-full min-h-0" data-testid="look-flow">
      {week ? <FlowWeek data={data} size={size} ui={ui} /> : <FlowDay items={items} data={data} day={day} isToday={isToday} size={size} ui={ui} />}
    </div>
  );
}
