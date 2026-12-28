import React, { useMemo } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Clock,
  Copy,
  Flag,
  FolderSearch,
  ListChecks,
  Tags,
  Search,
  X,
} from 'lucide-react';
import { reviewBacklog, groupReview, filterReview, summarize, checks, ageDays } from './grooming.js';
import { timeline, day } from './historyModel.js';
import { projectsFor } from './observations.js';
import { useRead } from './useReader.js';
import { inspect } from './navigation.js';
import { Feature, Status } from './Feature.jsx';
import { ownerSays, shownOf } from './model.js';
import './grooming.css';
import { BulkSelection, UndoBatch, GroupSelection } from './BulkEdit.jsx';

const icons = {
  classification: Tags,
  priority: Flag,
  duplicates: Copy,
  placement: FolderSearch,
  status: ListChecks,
  age: Clock,
};
const notes = {
  classification: 'Compare the work class with the filing, identifier and title. Suggestions require review.',
  priority: 'No priority recorded. Review importance before planning.',
  duplicates: 'Repeated IDs or matching titles within a project. Compare the records before deciding.',
  placement: 'Missing placement, a missing parent or open work inside a parked group.',
  status: 'Open items with a landed ID at import or a status note. Verify the outcome.',
  age: 'The most recent change found in the loaded history is at least ' + ageDays + ' days old.',
};
const reset = { picks: '', bucket: '', items: '', check: '', query: '', offset: '', item: '' };
const number = (n) => n.toLocaleString('en-US');
const pageSize = 25;

export function Grooming(ctx) {
  const { data, route, go, index, workspace, refresh } = ctx;
  const history = useRead(workspace, '/history?cut=' + data.cut + '&project=' + encodeURIComponent(workspace));
  const all = useMemo(
    () => reviewBacklog(data, index, route.project, history.data ? timeline(history.data) : []),
    [data, index, route.project, history.data],
  );
  const review = route.bucket ? summarize(filterReview(all, { bucket: route.bucket })) : all;
  const projects = projectsFor(data);
  const check = Object.hasOwn(checks, route.check) || route.check === 'flagged' ? route.check : '';
  const entries = filterReview(review, { ...route, check });
  const selected = index.byId.get(route.item);
  const current = selected && all.entries.find((e) => e.row.id === route.item);
  const bucket = data.blocks.find((b) => b.id === route.bucket);
  const change = (params, replace = false) =>
    go({ item: '', offset: '', ...(!('offset' in params) && { picks: '' }), ...params }, replace);
  const list = route.items === '1' || !!route.bucket;
  const show = (id) => inspect(go, id);
  const ageWaiting = check === 'age' && !history.data;
  const choose = (id) => change({ check: check === id ? '' : id });
  return (
    <section className="gr" aria-label="Backlog grooming">
      <header className="rr-line rr-between">
        <div>
          {route.bucket && (
            <button className="gr-back" onClick={() => change({ bucket: '', items: '' })}>
              <ArrowLeft /> All groups
            </button>
          )}
          <h2>{route.bucket ? bucket?.title || 'Unassigned' : 'Backlog grooming'}</h2>
          <div className="rr-line gr-sub">
            <button aria-pressed={!check} onClick={() => change({ check: '', query: '' })}>
              {number(review.entries.length)} in backlog
            </button>
            <button aria-pressed={check === 'flagged'} onClick={() => choose('flagged')}>
              {number(review.flagged)} flagged
            </button>
          </div>
        </div>
        <div className="rr-line">
          {(projects.length > 1 || route.project) && (
            <select
              aria-label="Grooming project"
              value={route.project || ''}
              onChange={(e) => go({ ...reset, project: e.target.value })}
            >
              <option value="">All projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          {!list && data.writableProjects?.length > 0 && (
            <button onClick={() => change({ items: '1' })}>Bulk edit</button>
          )}
          <UndoBatch {...{ data, route, refresh }} history={history.data} />
          <button
            onClick={() =>
              go({
                tab: 'work',
                mode: 'plan',
                selection: route.picks ? 'picked' : 'backlog',
                watch: route.picks ? '' : current?.row.id || '',
              })
            }
          >
            Planning <ArrowRight />
          </button>
        </div>
      </header>
      <nav className="gr-checks" aria-label="Review reasons">
        {Object.entries(checks).map(([key, title]) => {
          const Icon = icons[key];
          return (
            <button key={key} data-rm={'check-' + key} aria-pressed={check === key} onClick={() => choose(key)}>
              <Icon />
              <span>{title}</span>
              <b>{key === 'age' && !history.data ? '—' : number(review.counts[key])}</b>
            </button>
          );
        })}
      </nav>
      <div className="gr-notes">
        {notes[check] || 'Each item counts once even if it has several flags.'}{' '}
        {history.data ? (
          <>
            Loaded history has dates for {number(review.dated)} of {number(review.entries.length)} items.
          </>
        ) : history.error ? (
          <span className="rr-warn">Age check unavailable. {history.error}</span>
        ) : (
          'Checking dates…'
        )}
      </div>
      <div className={selected ? 'rr-layout' : ''}>
        <div className="rr-panel rr-left">
          <div className="gr-tools rr-line rr-between">
            {route.bucket ? (
              <h3>Backlog items</h3>
            ) : (
              <nav aria-label="Grooming results" className="rr-line">
                <button aria-pressed={!list} onClick={() => change({ items: '' })}>
                  Groups
                </button>
                <button aria-pressed={list} onClick={() => change({ items: '1' })}>
                  Items
                </button>
              </nav>
            )}
            <label className="rr-search">
              <Search />
              <input
                type="search"
                placeholder="Search groups, titles or IDs"
                aria-label="Search backlog"
                value={route.query || ''}
                onChange={(e) => change({ query: e.target.value }, true)}
              />
            </label>
          </div>
          {ageWaiting ? (
            <p className="rr-pad" role="status">
              {history.error || 'Checking dates…'}
            </p>
          ) : !entries.length ? (
            <div className="rr-pad" role="status">
              {review.entries.length ? 'No backlog items match these filters.' : 'No open backlog items in this scope.'}
              <button onClick={() => go({ ...reset, project: '' })}>Clear filters</button>
            </div>
          ) : list ? (
            <Items
              key={JSON.stringify([route.project, route.bucket, route.check, route.query])}
              {...{ route, entries, change, show, data, refresh, go }}
            />
          ) : (
            <GroupSelection {...{ route, go, data, refresh }}>
              <Groups
                groups={groupReview(entries, review.entries)}
                filtered={!!check || !!route.query?.trim()}
                open={(id) => change({ bucket: id, items: '1' })}
              />
            </GroupSelection>
          )}
        </div>
        {selected && (
          <Feature key={selected.id} {...ctx} selected={selected}>
            <div className="gr-reasons">
              <div className="rr-line rr-between">
                <h3>Review notes</h3>
                <button
                  aria-label="Close review"
                  onClick={() => {
                    document.querySelector('.gr-item[aria-pressed=true]')?.focus();
                    go({ item: '' });
                  }}
                >
                  <X />
                </button>
              </div>
              {!current ? (
                <p>Outside this backlog scope.</p>
              ) : (
                <>
                  <small>
                    {current.row.priority || 'No priority'} ·{' '}
                    {current.changed ? 'Last seen ' + day(current.changed) : 'No date in loaded history'}
                  </small>
                  {!current.flags.length && <p>No review flags in the available data.</p>}
                  {current.flags.map((key) => (
                    <p key={key}>{current.reasons[key]}</p>
                  ))}
                  {current.peers.map((peer) => (
                    <button key={peer.id} onClick={() => show(peer.id)}>
                      View {peer.code ?? peer.id} · {peer.priority || 'No priority'} <ChevronRight />
                    </button>
                  ))}
                </>
              )}
            </div>
          </Feature>
        )}
      </div>
    </section>
  );
}

function Groups({ groups, open, filtered, toggle, picked }) {
  const largest = Math.max(...groups.map((g) => g.total));
  return (
    <section aria-label="Backlog groups">
      <div className="gr-grid gr-head">
        <span>Group · {groups.length}</span>
        <span>Backlog size</span>
        <span>{filtered ? 'Matches' : 'Flagged'}</span>
        <span>Items</span>
      </div>
      {groups.map((g) => (
        <div className="bulk-row" key={g.id}>
          <label className="bulk-box">
            <input
              type="checkbox"
              aria-label={'Select entire group ' + g.title}
              checked={picked.includes(g.id)}
              onChange={() => toggle(g.id)}
            />
          </label>
          <button className="gr-grid" data-rm={'bucket-' + g.id} onClick={() => open(g.id)}>
            <span>{g.title}</span>
            <span className="gr-bar" aria-hidden="true">
              <i style={{ width: (100 * g.total) / largest + '%' }}>
                <i style={{ width: (100 * (filtered ? g.count : g.flagged)) / g.total + '%' }} />
              </i>
            </span>
            <span>{number(filtered ? g.count : g.flagged)}</span>
            <b>{number(g.total)}</b>
            <ChevronRight />
          </button>
        </div>
      ))}
    </section>
  );
}

function Items({ entries, route, show, change, data, refresh, go }) {
  const start = Math.min(
    Math.max(0, parseInt(route.offset, 10) || 0),
    Math.floor((entries.length - 1) / pageSize) * pageSize,
  );
  const end = Math.min(start + pageSize, entries.length);
  return (
    <section aria-label="Backlog items">
      <div className="gr-page rr-line rr-between">
        <small role="status">
          {number(start + 1)}–{number(end)} of {number(entries.length)}
        </small>
        <div className="rr-line">
          <button disabled={!start} onClick={() => change({ offset: Math.max(0, start - pageSize) })}>
            Previous
          </button>
          <button disabled={end === entries.length} onClick={() => change({ offset: end })}>
            Next
          </button>
        </div>
      </div>
      <BulkSelection {...{ entries, data, refresh, route, go }} page={entries.slice(start, end)}>
        {(checkbox) =>
          entries.slice(start, end).map(({ row, flags, changed, group }) => (
            <div className="bulk-row" key={row.id}>
              {checkbox(row)}
              <button
                className="gr-item"
                data-rm={'review-' + row.id}
                aria-pressed={route.item === row.id}
                onClick={() => show(row.id)}
              >
                <span className="rr-line">
                  <b>{row.id}</b>
                  <Status value={shownOf(row)} id={row.id} says={ownerSays(row)} />
                  {row.priority && <small>{row.priority}</small>}
                </span>
                <strong>{row.title}</strong>
                {!route.bucket && <small>{group?.title || 'Unassigned'}</small>}
                {!!flags.length && (
                  <span className="rr-line gr-tags">
                    {flags.map((key) => (
                      <span key={key}>
                        {checks[key]}
                        {key === 'age' ? ' · ' + day(changed) : ''}
                      </span>
                    ))}
                  </span>
                )}
              </button>
            </div>
          ))
        }
      </BulkSelection>
    </section>
  );
}
