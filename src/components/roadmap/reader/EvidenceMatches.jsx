import React from 'react';
import { matchesType } from './records.js';
import { inspect } from './navigation.js';
import { match, saidOf, shownOf, statusWord } from './model.js';

function Section({ name, items, children, kind }) {
  const [size, show] = React.useState(() => {
    // A keyboard return can target a hit beyond the first page.
    const key = window.history.state?.reader?.key;
    const restored = kind && key ? items.findIndex((row) => 'found-' + kind + '-' + row.id === key) : -1;
    return Math.max(5, restored + 1);
  });
  if (!items.length) return null;
  return (
    <section>
      <strong>
        {name} · {items.length}
      </strong>
      {items.slice(0, size).map((row, i) => (
        <div key={i}>{children(row, i)}</div>
      ))}
      {items.length > size && <button onClick={() => show(size + 20)}>Show more {name.toLowerCase()}</button>}
    </section>
  );
}

// These are supporting records from this same cut. Never include them in
// active selection, edit payloads, project totals or build eligibility.
export function EvidenceMatches({ data, index, route, go, hasFeatures = false }) {
  const query = route.q?.trim().toLowerCase();
  if (!query) return null;
  const fits = (row) =>
    matchesType(row, route.recordType) && (!route.group || route.group === row?.parent) && (!route.status || (!!row && route.status === saidOf(row)));
  const has = (...fields) => fields.join(' ').toLowerCase().includes(query);
  const tasks = (data.tasks ?? []).filter(
    (t) => fits(index.byId.get(t.parent)) && has(t.id, t.title, ...(t.units ?? [])),
  );
  const archived = (data.references ?? []).filter((a) => fits(a) && match(a, query));
  const skipped = route.group || route.status || route.recordType ? [] : (data.skipped ?? []).filter((s) => has(s.id, s.reason, s.text));
  const groups = route.group || route.status || route.recordType ? [] : (data.blocks ?? []).filter((g) => has(g.id, g.title));
  const n = groups.length + archived.length + tasks.length + skipped.length;
  if (!n) return !hasFeatures && <p className="rr-pad">No matching records. Try clearing the filters.</p>;
  return (
    <details
      key={JSON.stringify([query, route.group, route.status, route.recordType])}
      className="rr-evidence"
      open={!hasFeatures || !!window.history.state?.reader?.key?.startsWith('found-')}
    >
      <summary>
        {n} other {n === 1 ? 'match' : 'matches'} in this snapshot
      </summary>
      <Section kind="group" name="Program groups" items={groups}>
        {(group) => (
          <button
            data-rm={'found-group-' + group.id}
            onClick={() => go({ tab: 'map', group: group.id, q: '', page: '', item: '', target: '' })}
          >
            {group.title}
          </button>
        )}
      </Section>
      <Section kind="task" name="Task evidence" items={tasks}>
        {(task) => {
          const owner = index.byId.get(task.parent);
          const title = task.title?.startsWith(task.id)
            ? task.title
            : [task.id, task.title].filter(Boolean).join(' · ');
          const units = (task.units ?? []).filter((id) => id !== task.id);
          return (
            <>
              {owner ? (
                <button
                  data-rm={'found-task-' + task.id}
                  onClick={() => inspect(go, owner.id, { target: '', q: '', page: '' })}
                >
                  {title}
                </button>
              ) : (
                <strong>{title}</strong>
              )}
              <small>
                {owner ? owner.id : 'No matching parent'} ·{' '}
                {task.decision === 'verified' ? 'Verified at import' : 'Possible match only'}
                {units.length ? ' · ' + units.join(', ') : ''}
              </small>
            </>
          );
        }}
      </Section>
      <Section kind="archive" name="Archived prerequisites" items={archived}>
        {(row) => (
          <button
            data-rm={'found-archive-' + row.id}
            aria-pressed={route.item === row.id}
            onClick={() => inspect(go, row.id, { target: '' })}
          >
            {row.id} · {row.title} · {statusWord(shownOf(row))}
          </button>
        )}
      </Section>
      <Section name="Excluded entries" items={skipped}>
        {(s) => (
          <p>
            {s.line && 'Line ' + s.line + ' · '}
            {s.id} · {s.reason} {s.text}
          </p>
        )}
      </Section>
    </details>
  );
}
