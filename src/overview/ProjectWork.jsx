import React from 'react';
import { ArrowRight, ChevronRight, Plus } from 'lucide-react';
import { showRecords } from '../../lib/url-state.js';
import { statusWord } from '../lib/statusWord.js';
import { pairLinkBackTo } from '../lib/wsFetch.js';
import { DecisionsUnread } from './DecisionsUnread.jsx';
import { ApprovalsLink } from './Approvals.jsx';
import './project-work.css';
import useKeptFilter from '../lib/useKeptFilter.js';

const order = ['BLOCKED', 'IN_PROGRESS', 'IN_REVIEW', 'PLANNED', 'BACKLOG'];
const colors = { BLOCKED: 'held', IN_PROGRESS: 'accent', IN_REVIEW: 'next', PLANNED: 'next', COMPLETE: 'done' };
const rank = status => order.includes(status) ? order.indexOf(status) : status === 'COMPLETE' ? 10 : 9;
const color = status => 'var(--' + (colors[status] || 'wait') + ')';

function recordLink(workspace, id) {
  const params = new URLSearchParams({ view: 'tree' });
  if (workspace) {
    showRecords(params, workspace);
    params.set('rm_item', id);
  }
  return '?' + params;
}

export default function ProjectWork({ data, page, go, shell, workspaceId, refresh, busy, approvals }) {
  const { items, skipped, unavailable } = data.projectWork;
  const [selected, select] = useKeptFilter(['project features', 'status']);
  const [query, search] = useKeptFilter(['project features', 'search']);
  const compact = page === 'home';
  const counts = new Map();
  for (const { status } of items) counts.set(status, (counts.get(status) || 0) + 1);
  const groups = [...counts].sort(([a], [b]) => rank(a) - rank(b));
  const active = counts.has(selected) ? selected : null;
  const term = compact ? '' : query.trim().toLowerCase();
  const rows = items.filter(f => (!active || f.status === active) && (f.id + ' ' + f.title).toLowerCase().includes(term))
    .sort((a, b) => rank(a.status) - rank(b.status) || a.id.localeCompare(b.id, 'en', { numeric: true }));
  return (
    <section className="projectWork">
      {data.asksUnread && <DecisionsUnread {...{ data, refresh, busy }} />}
      {!!data.asks?.length && <button className="ghost" onClick={() => go('review')}>Awaiting your decision ({data.asks.length}) <ArrowRight /></button>}
      <ApprovalsLink approvals={approvals} />
      <div className="sectionHead">
        <h2>Project features {items.length > 0 && <span className="number">{items.length}</span>}</h2>
        <a href="?view=tree">Roadmap <ArrowRight /></a>
        {shell?.onCreateFeature
          ? <button className="ghost" onClick={shell.onCreateFeature}><Plus /> New feature</button>
          : <a href={pairLinkBackTo(window.location.pathname + window.location.search)}>Pair browser to create features <ArrowRight /></a>}
      </div>
      {unavailable && <p className="caution" role="alert">Project features unavailable. {unavailable} <button onClick={refresh}>Retry</button></p>}
      {skipped > 0 && <p className="caution" role="alert">Could not read {skipped} roadmap {skipped === 1 ? 'entry' : 'entries'}. <button onClick={refresh}>Retry</button></p>}
      {!items.length && !unavailable && (shell?.onCreateFeature
        ? <p>Create your first feature to start tracking work on the roadmap.</p>
        : <div className="featureStart">
            <h3>Create your first feature</h3>
            <p>Pair this browser to create features here. Or run this example in your project folder and refresh.</p>
            <code>compose feature APP-1 "Set up the project"</code>
            <button className="ghost" onClick={refresh}>Refresh features</button>
          </div> )}
      {!!items.length && <>
        <div className="featureBar" aria-hidden="true">
          {groups.map(([status, n]) => <span key={status} style={{ flex: n, background: color(status) }} />)}
        </div>
        <div className="featureFilters" role="group" aria-label="Filter by feature status">
          <button aria-pressed={!active} onClick={() => select('')}>All {items.length}</button>
          {groups.map(([status, n]) => (
            <button key={status} aria-pressed={active === status} onClick={() => select(active === status ? null : status)}>
              <i style={{ background: color(status) }} />{statusWord(status)} {n}
            </button>
          ))}
          {!compact && <input type="search" aria-label="Find a feature" placeholder="Find a feature" value={query} onChange={e => search(e.target.value)} />}
        </div>
        {(compact ? rows.slice(0, 5) : rows).map(({ id, title, status }) => (
          <a key={id} className="featureRow" href={recordLink(workspaceId, id)}>
            <strong>{title}{title !== id && <small>{id}</small>}</strong>
            <span style={{ color: color(status) }}>{statusWord(status)}</span><ChevronRight />
          </a>
        ))}
        {!rows.length && <p role="status">No features match this search.</p>}
        {compact && rows.length > 5 && <button className="ghost" onClick={() => go('work')}>View all {rows.length} features <ArrowRight /></button>}
      </>}
    </section>
  );
}
