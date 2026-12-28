import React from 'react';
import { factorLabels, summarizeFactors, factorKeys, shiftDay } from './planningFactors.js';
import { isOpen } from './schedule.js';
import './planning-factors.css';

export function FactorSummary({ value }) {
  const lines = summarizeFactors(value);
  return (
    <div className="pf-summary">
      {lines.length ? lines.map((line) => <small key={line}>{line}</small>) : <small>Planning factors unknown</small>}
    </div>
  );
}

export function Effort({ graph }) {
  const { minutes, unknown } = graph.effort;
  return (
    <small>
      {minutes == null
        ? 'Effort unknown' + (unknown.length ? ' · missing or unverified for ' + unknown.length : '')
        : minutes + ' min on the longest remaining path'}
    </small>
  );
}

const choices = { risk: ['low', 'medium', 'high'], release: ['clear', 'hold'] };
export function PlanningFactors({ form, update, error, proposed, current, reset, changed }) {
  const total = Math.max(current.effort.minutes ?? 0, proposed.effort.minutes ?? 0);
  return (
    <details className="pf-editor">
      <summary>
        Planning factors ·{' '}
        {error || (form.remainingMinutes === '' ? 'Remaining effort unknown' : form.remainingMinutes + ' min left')}
        {changed && ' · Draft'}
      </summary>
      <div className="pf-fields">
        {Object.entries(factorLabels).map(([key, title]) => {
          const attrs = { value: form[key], onChange: (e) => update({ ...form, [key]: e.target.value }) };
          const date = ['start', 'end'].includes(key);
          return (
            <label key={key}>
              {title}
              {choices[key] ? (
                <select {...attrs}>
                  <option value="">Unknown</option>
                  {choices[key].map((choice) => (
                    <option key={choice} value={choice}>
                      {choice[0].toUpperCase() + choice.slice(1)}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  {...attrs}
                  type={date ? 'date' : 'text'}
                  inputMode={key.endsWith('Minutes') ? 'numeric' : undefined}
                  placeholder={
                    key === 'people'
                      ? 'Names, separated by commas'
                      : key === 'files'
                        ? 'src/view.js, docs/plan.md'
                        : 'Unknown'
                  }
                />
              )}
            </label>
          );
        })}
      </div>
      {error && <p role="alert">{error}</p>}
      <small>
        Leave unknowns blank. Use product-relative file paths. Dates describe a planning window. Release notes do not
        grant approval.
      </small>
      {!error && total > 0 && (
        <div className="pf-compare" aria-label="Longest remaining effort">
          {[
            ['Recorded', current],
            ['Draft', proposed],
          ].map(([title, graph]) => (
            <div key={title}>
              <span>{title}</span>
              <span className="pf-bar">
                <i style={{ width: (100 * (graph.effort.minutes ?? 0)) / total + '%' }} />
              </span>
              <span>{graph.effort.minutes == null ? 'Unknown' : graph.effort.minutes + ' min'}</span>
            </div>
          ))}
          <small>Most remaining minutes along a dependency path. Assumes parallel work and excludes waiting.</small>
        </div>
      )}
      <button onClick={reset} disabled={!changed}>
        Reset planning factors
      </button>
    </details>
  );
}

// Calendar windows are date labels in the project's plan, never local midnight timestamps.
export function PlanCalendar({ rows, focus }) {
  const [day, setDay] = React.useState('');
  const open = rows.filter(isOpen);
  const dates = open
    .filter((r) => r.planningFactors?.start && r.planningFactors?.end)
    .sort((a, b) => a.planningFactors.start.localeCompare(b.planningFactors.start) || a.id.localeCompare(b.id));
  if (!dates.length) return <small>No complete planning windows · {open.length} open items without both dates</small>;
  const selected = day || dates[0].planningFactors.start;
  const shown = dates.filter(({ planningFactors: f }) => f.start <= selected && selected <= f.end);
  const monday = (new Date(selected + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = shiftDay(selected, i - monday);
    const count = dates.filter(({ planningFactors: f }) => f.start <= date && date <= f.end).length;
    return { date, count };
  });
  const peak = Math.max(1, ...week.map((d) => d.count));
  const keys = (row) =>
    factorKeys(row).map((key) => (key.startsWith('person ') ? 'Person · ' + key.slice(7) : 'File · ' + key.slice(5)));
  const counts = new Map();
  for (const row of shown) for (const key of keys(row)) counts.set(key, 1 + (counts.get(key) ?? 0));
  return (
    <details className="pf-editor">
      <summary>
        Planning calendar · {dates.length} windows · {open.length - dates.length} incomplete
      </summary>
      <div className="rr-line">
        <button
          aria-label="Previous week"
          disabled={!shiftDay(selected, -7)}
          onClick={() => setDay(shiftDay(selected, -7))}
        >
          ‹
        </button>
        <label>
          Show overlaps on{' '}
          <input
            type="date"
            min="1000-01-01"
            max="9999-12-31"
            value={selected}
            onChange={(e) => {
              if (e.target.validity.valid) setDay(e.target.value);
            }}
          />
        </label>
        <button aria-label="Next week" disabled={!shiftDay(selected, 7)} onClick={() => setDay(shiftDay(selected, 7))}>
          ›
        </button>
        <strong>{shown.length} in scope</strong>
      </div>
      <div className="pf-week" role="group" aria-label="Open items per day">
        {week.map(({ date, count }, i) =>
          date ? (
            <button
              key={date}
              aria-label={date + ' · ' + count + ' items'}
              aria-pressed={date === selected}
              onClick={() => setDay(date)}
            >
              <span>{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]}</span>
              <strong>{Number(date.slice(-2))}</strong>
              <span className="pf-level">
                <i style={{ height: (100 * count) / peak + '%' }} />
              </span>
              <span>{count}</span>
            </button>
          ) : (
            <span key={i} />
          ),
        )}
      </div>
      <div className="pf-dates" aria-label="Jump to a start date">
        {[...new Set(dates.map((r) => r.planningFactors.start))].map((start) => (
          <button key={start} aria-pressed={start === selected} onClick={() => setDay(start)}>
            {start}
          </button>
        ))}
      </div>
      <small>
        Recorded windows in this selection. Shared people and files indicate possible conflicts. These dates do not
        reserve capacity.
      </small>
      <div className="pf-overlaps">
        {shown.map((row) => {
          const f = row.planningFactors;
          const shared = keys(row).filter((key) => counts.get(key) > 1);
          return (
            <button key={row.id} onClick={() => focus(row.id)}>
              <b>
                {row.id} · {row.title}
              </b>
              <small>
                {f.start} to {f.end} ·{' '}
                {f.remainingMinutes == null ? 'Remaining effort unknown' : f.remainingMinutes + ' min left'} ·{' '}
                {f.risk ?? 'Unknown'} risk · Release {f.release ?? 'unknown'}
              </small>
              {shared.length > 0 && <small className="rr-warn">Shared · {shared.join(' · ')}</small>}
            </button>
          );
        })}
      </div>
    </details>
  );
}
