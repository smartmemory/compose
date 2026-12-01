/**
 * BoardLook.jsx — the readable look (COMP-PLAN-LOOK-1): unit names in three columns, STUCK | MOVING by step | LANDED.
 * Groups are by lane on one day and by day for the week; big groups fold behind a count; each column scrolls inside itself.
 */
import React from 'react';
import { LOOK_STATES, MOVE_STEPS, LIVE_ONLY_STEPS } from '../lookData.js';
import { groupItems } from './lookParts.js';
import { Zone, FOCUS, blockLabel, linkAttr, linkOutline, UNLINKED_OPACITY } from './lookUi.jsx';

function Card({ item, ui }) {
  return (
    <button
      type="button" data-testid="look-block" data-key={item.key} data-linked={linkAttr(item)} aria-label={blockLabel(item)}
      onClick={(e) => ui.open(item, e.currentTarget)}
      onMouseEnter={(e) => ui.hover(item, e.currentTarget)} onMouseLeave={ui.unhover}
      onFocus={(e) => ui.hover(item, e.currentTarget)} onBlur={ui.unhover}
      className={`block w-full text-left text-[11px] truncate rounded px-1 py-px hover:bg-muted ${FOCUS} ${linkOutline(item)}`}
    >
      <span className={`inline-block w-2 h-2 rounded-full mr-1.5 align-middle`} style={{ background: LOOK_STATES[item.state].color, opacity: item.linkState === 'unlinked' ? UNLINKED_OPACITY : 1 }} />
      {item.name}{item.linkState === 'unlinked' && <span className="text-muted-foreground"> · unlinked</span>}
      {item.linkState === 'unknown' && <span className="text-muted-foreground"> · roadmap not checked</span>}
      {item.linkState === 'ambiguous' && <span className="text-muted-foreground"> · roadmap ambiguous</span>}
    </button>
  );
}

/**
 * COMP-PLAN-LOOK-DAY-1: one day is a flat list of names per step (no per-lane groups; the lane is in the tip, the panel and
 * the lane chips). The week is labelled by day, each day's names under a plain heading. Each column scrolls inside itself.
 */
function Groups({ items, keyOf, ui }) {
  if (!keyOf) return items.map((i) => <Card key={i.key} item={i} ui={ui} />);
  return groupItems(items, keyOf).map(([k, list]) => (
    <div key={k} className="my-px" data-testid="board-day-group">
      <div className="text-[11px] text-muted-foreground truncate">{k} <b className="text-foreground">{list.length}</b></div>
      <div className="pl-2">{list.map((i) => <Card key={i.key} item={i} ui={ui} />)}</div>
    </div>
  ));
}

export default function BoardLook({ data, day, items, ui }) {
  const week = day === 'week';
  const label = Object.fromEntries(data.days.map((d) => [d.date, d.label]));
  const keyOf = week ? (i) => label[i.date] : null;
  const isToday = !week && data.days.find((d) => d.date === day)?.isToday;
  const stuck = items.filter((i) => i.zone === 'stuck');
  const moving = items.filter((i) => i.zone === 'moving');
  const landed = items.filter((i) => i.zone === 'landed').sort((a, b) => (b.since ?? 0) - (a.since ?? 0));
  return (
    <div className="grid h-full min-h-0 gap-2" style={{ gridTemplateColumns: '1fr 2.4fr 1fr' }} data-testid="look-board">
      <Zone title="STUCK" count={stuck.length} testId="board-col-stuck"><Groups items={stuck} keyOf={keyOf} ui={ui} /></Zone>
      <Zone title="MOVING" sub="by step" count={moving.length} testId="board-col-moving">
        <div className="flex gap-1.5 h-full min-h-0">
          {MOVE_STEPS.map((s) => {
            const l = moving.filter((i) => i.state === s);
            if (!l.length) return null;
            return (
              <div key={s} className="flex-1 min-w-0 min-h-0 flex flex-col">
                <div className="text-[11px] text-muted-foreground shrink-0">{LOOK_STATES[s].label} <b className="text-foreground">{l.length}</b></div>
                <div className="min-h-0 flex-1 overflow-auto"><Groups items={l} keyOf={keyOf} ui={ui} /></div>
              </div>
            );
          })}
          {!isToday && (
            <div className="flex-1 min-w-0 text-[11px] text-muted-foreground">
              {LIVE_ONLY_STEPS.map((s) => LOOK_STATES[s].label).join(', ')}: not recorded for past days
            </div>
          )}
        </div>
      </Zone>
      <Zone title="LANDED" count={landed.length} testId="board-col-landed"><Groups items={landed} keyOf={keyOf} ui={ui} /></Zone>
    </div>
  );
}
