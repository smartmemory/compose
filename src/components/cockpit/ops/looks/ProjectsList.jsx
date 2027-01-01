/**
 * ProjectsList.jsx — the Live work view's Projects column (COMP-DAY-PROJECTS-LIST-1, accepted sketch shot 41): "All N",
 * one row per project with its count (module rows under it when the lane names one), then "Unassigned". A click focuses the
 * view on that row; a second click or All clears. Keyboard: arrow up/down move between rows, Enter or Space picks, Esc
 * clears. Hover or focus shows today's open work or historical rows, plus landings. When the Live work panel is narrow (`narrow`, measured on the
 * panel, not the viewport) the list collapses to a select.
 *
 * Rows come from `lookData.projectRows` (the one join), so a count is the number of blocks the focus shows.
 */
import React, { useRef, useState } from 'react';
import { FOCUS } from './lookUi.jsx';
import { UNASSIGNED } from '../lookData.js';
import { whyWords } from '../../../../lib/sourceWords.js';

/** The rows in screen order: All, each project then its modules, Unassigned. */
export function flatRows(list) {
  const out = [{ key: null, label: 'All', count: list.all, depth: 0 }];
  for (const r of list.rows) {
    out.push({ ...r, depth: 0 });
    for (const m of r.modules) out.push({ ...m, depth: 1 });
  }
  out.push({ ...list.unassigned, depth: 0 });
  return out;
}

/** Keep a module attached to its project in every time range. */
function tipText(row, dayName) {
  if (row.key == null) return `Every block on ${dayName}`;
  const name = row.parent ? `${row.parent} / ${row.label}` : row.label;
  if (dayName === 'Today') return `${name} on ${dayName}: open ${row.open}, landed ${row.landed}`;
  return `${name} · ${dayName} · ${row.count} daily ${row.count === 1 ? 'row' : 'rows'} · ${row.landed} landed`;
}

const testKey = (k) => (k == null ? 'all' : k);

/**
 * `list` = projectRows(...); `selected` a row key or null; `status` the project model read (`ok`, `loading`, `error`);
 * `dayName` names the range for the tip ("Today", "this week").
 */
export default function ProjectsList({ list, selected, onSelect, status = 'ok', error = null, dayName = '', narrow = false }) {
  const unavailable = status !== 'ok';
  // An unread model gives no block a project: only All is listed (never an "Unassigned 0" that is really "not checked").
  const rows = unavailable ? flatRows(list).slice(0, 1) : flatRows(list);
  const [active, setActive] = useState(null); // the row under the pointer or keyboard focus (tip)
  const refs = useRef([]);
  const at = Math.max(0, rows.findIndex((r) => r.key === selected));
  const [cursor, setCursor] = useState(at);
  const focusRow = (i) => { const n = (i + rows.length) % rows.length; setCursor(n); refs.current[n]?.focus?.(); };
  const pick = (key) => onSelect(key == null || key === selected ? null : key);

  const onKeyDown = (ev) => {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); focusRow(cursor + 1); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); focusRow(cursor - 1); }
    else if (ev.key === 'Home') { ev.preventDefault(); focusRow(0); }
    else if (ev.key === 'End') { ev.preventDefault(); focusRow(rows.length - 1); }
    else if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(rows[cursor]?.key ?? null); }
    else if (ev.key === 'Escape' && selected != null) { ev.preventDefault(); ev.stopPropagation(); onSelect(null); focusRow(0); }
  };

  const tipRow = active == null ? null : rows.find((r) => testKey(r.key) === active);

  return (
    <aside data-testid="look-projects" aria-label="Projects"
      className={`relative shrink-0 rounded-md border border-border bg-card/40 p-1.5 text-xs ${narrow ? 'w-full' : 'w-[170px] sticky top-0 self-start max-h-full overflow-auto'}`}>
      <div className="font-semibold text-foreground mb-1 px-1">Projects</div>

      {/* narrow panel: the same rows as a select */}
      {narrow && (<label className="block">
        <span className="sr-only">Project</span>
        <select data-testid="look-projects-select" value={selected ?? ''} disabled={unavailable}
          onChange={(e) => onSelect(e.target.value || null)} className={`w-full rounded-md border border-border bg-background px-1 py-0.5 text-xs ${FOCUS}`}>
          {rows.map((r) => (
            <option key={testKey(r.key)} value={r.key ?? ''}>{r.depth ? '  - ' : ''}{r.label} ({r.count})</option>
          ))}
        </select>
      </label>)}

      {!narrow && (<div role="listbox" aria-label="Projects" onKeyDown={onKeyDown} data-testid="look-projects-list"
        className="flex flex-col gap-px">
        {rows.map((r, i) => {
          const on = r.key === selected || (r.key == null && selected == null);
          const dim = r.count === 0 && !on;
          const k = testKey(r.key);
          const disabled = unavailable && r.key != null;
          return (
            <div key={k} ref={(el) => { refs.current[i] = el; }} role="option" aria-selected={on} aria-disabled={disabled || undefined}
              tabIndex={i === cursor ? 0 : -1} data-testid={`look-project-${k}`} data-count={r.count}
              aria-describedby={active === k ? 'look-project-tip' : undefined}
              onClick={() => { if (!disabled) { setCursor(i); pick(r.key); } }}
              onFocus={() => { setCursor(i); setActive(k); }} onBlur={() => setActive(null)}
              onMouseEnter={() => setActive(k)} onMouseLeave={() => setActive(null)}
              className={`flex items-center justify-between gap-2 rounded px-1.5 py-0.5 cursor-pointer select-none ${r.depth ? 'pl-4 text-[11px]' : ''}
                ${on ? 'bg-sky-500/20 border border-sky-500 font-semibold text-foreground' : 'border border-transparent hover:bg-muted'}
                ${dim || disabled ? 'text-muted-foreground' : ''} ${r.key === UNASSIGNED ? 'italic' : ''} ${FOCUS}`}>
              <span className="truncate pr-1">{r.label}</span>
              <b className="tabular-nums">{r.count}</b>
            </div>
          );
        })}
      </div>)}

      {!narrow && tipRow && (
        <div role="tooltip" id="look-project-tip" data-testid="look-project-tip"
          className="mt-1 rounded border border-border bg-popover px-1.5 py-1 text-[11px] text-muted-foreground">
          {tipText(tipRow, dayName)}
        </div>
      )}
      {(status === 'loading' || status === 'unknown') && <div className="mt-1 px-1 text-[11px] text-muted-foreground" data-testid="look-projects-loading">reading projects...</div>}
      {status === 'error' && (
        <div className="mt-1 px-1 text-[11px] text-amber-600" role="note" data-testid="look-projects-error">
          {whyWords(error) || 'Projects could not be read.'} No block is given a project.
        </div>
      )}
    </aside>
  );
}
