// Browse by stage or search within the current group. The selection is independent of the target.
import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { match, ownerSays, shownOf } from './model.js';
import { Status } from './Feature.jsx';
import { parallelAddress } from './navigation.js';

export function PathBrowser({ cluster, data, route, plan, go, aim, path }) {
  const starts = (path.columns[0] ?? []).filter(row => !plan.releaseHolds.has(row.id));
  return (
    <>
      <div className="rr-line rr-between lp-filters">
        <div className="rr-line">
          {plan.scoped ? (
            <>
              <strong>
                {route.cohort === 'shortlist' ? 'Portfolio shortlist' : route.cohort === 'picked'
                  ? 'Grooming selection'
                  : route.cohort === 'active'
                    ? 'Active plan'
                    : 'Backlog'}
              </strong>
              {route.project && <small>{route.project}</small>}
              {route.cohort === 'picked' && (
                <button
                  onClick={() =>
                    go({
                      tab: 'grooming',
                      items: route.picks?.startsWith('{') ? '' : '1',
                      item: '',
                      target: '',
                      cohort: '',
                    })
                  }
                >
                  Back to grooming
                </button>
              )}
              <button
                onClick={() =>
                  go({ tab: 'work', mode: 'plan', selection: route.cohort, watch: '', target: '', cohort: '' })
                }
              >
                {route.cohort === 'picked' ? 'Planning board' : 'Back to planning'}
              </button>
              <button onClick={() => go({ tab: 'work', mode: 'waves', selection: route.cohort, watch: '', wave: '' })}>
                Preview waves
              </button>
              <button onClick={() => go(parallelAddress())}>Whole roadmap</button>
            </>
          ) : (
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
          )}
          {!plan.scoped && route.project && (
            <button onClick={() => go(parallelAddress())}>Project · {route.project} ×</button>
          )}
          <small>{plan.total.toLocaleString()} open</small>
          {plan.scoped && (!plan.total || !!plan.unavailable) && (
            <small role="status" className="rr-warn">
              {plan.unavailable
                ? plan.unavailable + ' no longer open or available in this scope'
                : 'No open selections in this scope'}
            </small>
          )}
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
      {plan.scoped && (
        <small>Selected work by stage. The execution order below also includes outside prerequisites.</small>
      )}
      <Stages key={route.target} {...{ plan, go, route, aim }} />
      {plan.scoped && !path.blocked && starts.length > 0 && (
        <div>
          <div className="rr-line">
            <button
              aria-expanded={route.stage === 'starts'}
              onClick={() => go({ stage: route.stage === 'starts' ? '' : 'starts', find: '' })}
            >
              {starts.length > 1 ? 'Parallel starts' : 'First step'} · {starts.length}
            </button>
            <small>No open prerequisites · Check capacity and approval before starting.</small>
          </div>
          {route.stage === 'starts' && (
            <StageList
              title="First stage"
              results={starts}
              aim={aim}
              plan={plan}
              close={() => go({ stage: '' })}
            />
          )}
        </div>
      )}
    </>
  );
}

function Stages({ plan, route, go, aim }) {
  const [browse, setBrowse] = useState(false);
  const groups = [
    ...plan.stages.map((s) => ({ key: String(s.level), label: 'Stage ' + s.level, items: s.items })),
    { key: 'blocked', label: 'Blocked', items: plan.blocked },
    { key: 'review', label: 'Needs review', items: plan.check },
  ];
  const active = groups.find((g) => g.key === route.stage);
  const max = Math.max(1, ...groups.map((g) => g.items.length));
  const query = route.find?.trim();
  const separate = route.target && !plan.scoped && !query;
  const expanded = !separate || browse || !!active;
  const results = query ? groups.flatMap((g) => g.items).filter((r) => match(r, query)) : active?.items;
  return (
    <>
      {separate && (
        <div>
          <button aria-expanded={expanded} onClick={() => {
            setBrowse(!expanded);
            if (active) go({ stage: '' }, true);
          }}>
            {expanded ? 'Hide all stages' : 'Browse all stages'}
          </button>
        </div>
      )}
      {expanded && <div className="lp-stages" role="group" aria-label="Browse open work by stage">
        {groups.map((g) => (
          <button
            key={g.key}
            aria-label={g.label + ' ' + g.items.length.toLocaleString() + (g.items.length === 1 ? ' item' : ' items')}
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
      </div>}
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

function StageList({ title, results, aim, close, plan }) {
  // Back to a match beyond the first page must render the original button
  // before the reader restores focus. Derive the page from the current data.
  const [limit, set] = useState(() => {
    const key = globalThis.history?.state?.reader?.key;
    if (!key?.startsWith?.('path-result-')) return 20;
    const row = results.findIndex(item => 'path-result-' + item.id === key);
    return row < 20 ? 20 : 20 + 40 * Math.ceil((row - 19) / 40);
  });
  return (
    <section className="rr-panel lp-list">
      <div className="rr-line rr-between">
        <strong>
          {title} · {results.length} {results.length === 1 ? 'item' : 'items'}
        </strong>
        <button onClick={close}>Close</button>
      </div>
      {results.slice(0, limit).map((row) => (
        <button key={row.id} data-rm={'path-result-' + row.id} onClick={event => {
          event.currentTarget.focus({ preventScroll: true });
          aim(row.id);
        }}>
          <b>{row.id}</b> {row.title} {plan && !plan.inside(row) && <small>Outside selection</small>}
        </button>
      ))}
      {results.length > limit && <button onClick={() => set(limit + 40)}>Show more</button>}
    </section>
  );
}

export function PathSelection({ selected: row, go, aim, open, index, target, hold }) {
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
          <Status value={shownOf(row)} id={row.id} says={ownerSays(row)} />
          {hold && <small className="rr-warn">{hold.reason}</small>}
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
