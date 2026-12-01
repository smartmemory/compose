/**
 * BoardLook.jsx — the readable look (COMP-PLAN-LOOK-1): unit names in three columns, STUCK | MOVING by step | LANDED.
 * Groups are by lane on one day and by day for the week; big groups fold behind a count; each column scrolls inside itself.
 */
import React from 'react';
import { LOOK_STATES, MOVE_STEPS, LIVE_ONLY_STEPS } from '../lookData.js';
import { groupItems } from './lookParts.js';
import { Zone, FOCUS, blockLabel } from './lookUi.jsx';

function Card({ item, ui }) {
  return (
    <button
      type="button" data-testid="look-block" data-key={item.key} data-linked={item.linked ? '1' : '0'} aria-label={blockLabel(item)}
      onClick={(e) => ui.open(item, e.currentTarget)}
      onMouseEnter={(e) => ui.hover(item, e.currentTarget)} onMouseLeave={ui.unhover}
      onFocus={(e) => ui.hover(item, e.currentTarget)} onBlur={ui.unhover}
      className={`block w-full text-left text-[11px] truncate rounded px-1 py-px hover:bg-muted ${FOCUS}`}
    >
      <span className={`inline-block w-2 h-2 rounded-full mr-1.5 align-middle`} style={{ background: LOOK_STATES[item.state].color }} />
      {item.name}{!item.linked && <span className="text-muted-foreground"> · unlinked</span>}
    </button>
  );
}

/** Groups stay open up to this many cards in a column (it scrolls inside itself); a bigger column folds behind counts. */
const OPEN_MAX = 60;

function Groups({ items, keyOf, ui }) {
  const groups = groupItems(items, keyOf);
  const open = items.length <= OPEN_MAX;
  return groups.map(([k, list]) => (list.length === 1 && items.length <= OPEN_MAX
    ? <Card key={list[0].key} item={list[0]} ui={ui} />
    : (
      <details key={k} open={open} className="my-px">
        <summary className={`text-[11px] cursor-pointer truncate rounded ${FOCUS}`}>{k} <b>{list.length}</b></summary>
        <div className="pl-3">{list.map((i) => <Card key={i.key} item={i} ui={ui} />)}</div>
      </details>
    )));
}

export default function BoardLook({ data, day, items, ui }) {
  const week = day === 'week';
  const label = Object.fromEntries(data.days.map((d) => [d.date, d.label]));
  const keyOf = week ? (i) => label[i.date] : (i) => i.lane;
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
