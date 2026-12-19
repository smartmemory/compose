// Browse by stage or search within the current group. The selection is independent of the target.
import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { match } from './model.js';
import { Status } from './Feature.jsx';
import { parallelAddress } from './navigation.js';

export function PathBrowser({ cluster, data, route, plan, go, aim }) {
  return (
    <>
      <div className="rr-line rr-between lp-filters">
        <div className="rr-line">
          <select aria-label="Path scope" value={cluster} onChange={(e) => go(parallelAddress('', e.target.value))}>
            <option value="">Whole roadmap</option>
            {cluster && !data.blocks.some((g) => g.id === cluster) && (
              <option value={cluster}>Unavailable group · {cluster}</option>
            )}
            {data.blocks.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </select>
          {route.project && <button onClick={() => go(parallelAddress())}>Project · {route.project} ×</button>}
          <small>{plan.total.toLocaleString()} open</small>
        </div>
        <label className="rr-search">
          <Search />
          <input
            type="search"
            aria-label="Find path target"
            placeholder="Find a target by ID or title"
            value={route.find || ''}
            onChange={(e) => go({ find: e.target.value, stage: '' }, true)}
          />
        </label>
      </div>
      <Stages {...{ plan, go, route, aim }} />
    </>
  );
}

function Stages({ plan, route, go, aim }) {
  const groups = [
    ...plan.stages.map((s) => ({ key: String(s.level), label: 'Stage ' + s.level, items: s.items })),
    { key: 'blocked', label: 'Blocked', items: plan.blocked },
    { key: 'review', label: 'Needs review', items: plan.check },
  ];
  const active = groups.find((g) => g.key === route.stage);
  const max = Math.max(1, ...groups.map((g) => g.items.length));
  const query = route.find?.trim();
  const results = query ? groups.flatMap((g) => g.items).filter((r) => match(r, query)) : active?.items;
  return (
    <>
      <div className="lp-stages" role="group" aria-label="Browse open work by stage">
        {groups.map((g) => (
          <button
            key={g.key}
            disabled={!g.items.length}
            aria-pressed={active === g}
            data-kind={g.key}
            onClick={() => go({ stage: active === g ? '' : g.key, find: '' })}
          >
            <span>{g.label}</span>
            <b>{g.items.length.toLocaleString()}</b>
            <i style={{ width: (g.items.length ? Math.max(3, (100 * g.items.length) / max) : 0) + '%' }} />
          </button>
        ))}
      </div>
      {results && (
        <StageList
          key={query || active.key}
          title={query ? 'Matches' : active.label}
          {...{ results, aim }}
          close={() => go({ find: '', stage: '' })}
        />
      )}
    </>
  );
}

function StageList({ title, results, aim, close }) {
  const [limit, set] = useState(20);
  return (
    <section className="rr-panel lp-list">
      <div className="rr-line rr-between">
        <strong>
          {title} · {results.length} items
        </strong>
        <button onClick={close}>Close</button>
      </div>
      {results.slice(0, limit).map((row) => (
        <button key={row.id} onClick={() => aim(row.id)}>
          <b>{row.id}</b> {row.title}
        </button>
      ))}
      {results.length > limit && <button onClick={() => set(limit + 40)}>Show more</button>}
    </section>
  );
}

export function PathSelection({ selected: row, go, aim, open, index, target }) {
  const links = (title, ids) => (
    <div>
      <small>
        {title} · {ids.length}
      </small>
      {ids.map((id) =>
        index.byId.has(id) ? (
          <button key={id} title={index.byId.get(id).title} onClick={() => open(id)}>
            {index.byId.get(id).code ?? id}
          </button>
        ) : (
          <span key={id} className="rr-warn">
            {id} unavailable
          </span>
        ),
      )}
    </div>
  );
  return (
    <section className="rr-panel lp-selection" aria-label="Selected step">
      <div className="rr-line rr-between">
        <div>
          <strong>
            {row.id} · {row.title}
          </strong>
          <Status value={row.status} />
        </div>
        <div className="rr-line">
          {target !== row && (
            <button className="rr-primary" onClick={() => aim(row.id)}>
              Set as target
            </button>
          )}
          <button onClick={() => go({ tab: 'graph', target: row.id, item: row.id, rows: '' })}>Feature detail</button>
          {!row.archived && (
            <button onClick={() => go({ tab: 'work', mode: 'plan', watch: row.id, project: row.project })}>
              Plan work
            </button>
          )}
        </div>
      </div>
      <div className="lp-neighbors">
        {links('Requires', row.depends_on)}
        {links('Unlocks', index.next.get(row.id))}
      </div>
    </section>
  );
}
