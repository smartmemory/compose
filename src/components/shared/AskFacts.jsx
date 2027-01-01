/**
 * AskFacts.jsx — COMP-ROOM-PROJECT 007: the one line under an owner question: what it holds up, since when, and the choice the
 * asker recommended. Used by the inbox, the alerts list, Decisions and Fleet, so they cannot disagree. A part nobody recorded
 * is said as such; no recommendation is worked out here. Answered: says whether another open question still holds the work.
 *
 * `row`: `{id, unit?, holds?, asked_at?, default?, options?, text?}`; `age` (seconds) stands in for an older row with no `asked_at`.
 */
import React from 'react';
import { optionsOf, recommendedOf } from '../../../lib/ask-options.js';
import { questionUnit } from '@/lib/unitLabel.js';
import { useUnitIndex } from '@/lib/useUnitIndex.js';
import EntityLink from './EntityLink.jsx';

const pad = (n) => String(n).padStart(2, '0');

/** Seconds -> "3h 45m", "2d 4h", "12m", "under a minute". */
export function waitedWords(seconds) {
  const m = Math.floor(seconds / 60);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
}

function sinceWords(row, age, now) {
  const asked = Date.parse(row.asked_at ?? '');
  const at = Number.isFinite(asked) ? asked : Number.isFinite(age) ? now - age * 1000 : null;
  if (at === null) return 'when it was asked was not recorded';
  const d = new Date(at);
  const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
  return `waiting ${waitedWords(Math.max(0, now - at) / 1000)}, since ${day}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function AskFacts({ row, project, elsewhere, age, answered = false, others = [], now = Date.now(), unknown = 'What it holds up was not recorded' }) {
  const units = useUnitIndex(project);
  const label = row.unit ? questionUnit(row.unit, units, project, elsewhere) : null;
  const name = label ? (label.title ? `${label.title} (${label.code})` : label.code) : row.holds ?? null;
  const held = label?.link ? <EntityLink kind="unit" id={row.unit} label={name} className="text-[length:inherit]" /> : name;
  const options = optionsOf(row);
  const pick = recommendedOf(options, row.default);
  const cls = 'mt-0.5 break-words text-[11px] text-muted-foreground';
  if (answered) {
    const still = row.unit ? others.filter(o => o.unit === row.unit &&
      (o.id !== row.id || (o.version && row.version && o.version !== row.version) || (o.src && row.src && o.src !== row.src))) : [];
    if (!name) return null;
    return (
      <div data-testid="ask-facts" className={cls}>
        {still.length
          ? <>{held} still waits on: {still.map((o) => o.title ?? String(o.text ?? o.id).split('\n')[0]).join(' · ')}</>
          : <>No other question holds up {held}</>}
      </div>
    );
  }
  return (
    <div data-testid="ask-facts" className={cls}>
      {row.matchCount > 1 ? <>{held} · {row.matchCount} matching tasks. No specific attempt is linked.</> :
        label && !label.link ? <>Recorded task · {held}</> : name ? <>Holds up {held}</> : unknown}
      {' · '}{sinceWords(row, age, now)}
      {pick ? <> · <span className="font-medium text-foreground">Recommended: {pick}</span></> : options.length > 0 && ' · No recommendation was given'}
    </div>
  );
}
