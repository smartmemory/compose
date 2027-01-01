import React from 'react';
import { ArrowRight, ChevronRight, Plus } from 'lucide-react';
import { showRecords } from '../../lib/url-state.js';
import { statusWord } from '../lib/statusWord.js';
import { pairLinkBackTo } from '../lib/wsFetch.js';
import { DecisionsUnread } from './DecisionsUnread.jsx';
import { ApprovalsLink } from './Approvals.jsx';
import { ReadingProject } from './ReadingProject.jsx';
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
  const { items, skipped, unread = [], absent = [], missingStatus = [], doubled = [], stale = [], rowIssues: structure = [], unavailable } = data.projectWork;
  const [selected, select] = useKeptFilter(['project features', 'status']);
  const [query, search] = useKeptFilter(['project features', 'search']);
  const compact = page === 'home';
  const nameless = skipped - unread.length - missingStatus.length;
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
        {compact && <ReadingProject id={workspaceId} />}
        <a href="?view=tree">Roadmap <ArrowRight /></a>
        {shell?.onCreateFeature
          ? <button className="ghost" onClick={shell.onCreateFeature}><Plus /> New feature</button>
          : shell?.checkingBrowser ? <span role="status">Checking whether this is your own browser …</span>
          : <a href={pairLinkBackTo(window.location.pathname + window.location.search)}>Pair browser to create features <ArrowRight /></a>}
      </div>
      {unavailable && <p className="caution" role="alert">Project features unavailable. {unavailable} <button onClick={refresh}>Retry</button></p>}
      {absent.length > 0 && <p className="caution" role="alert">{absent.join(', ')} {absent.length === 1 ? 'is listed, but its roadmap folder does' : 'are listed, but their roadmap folders do'} not exist, so nothing of {absent.length === 1 ? 'it' : 'them'} is shown here. Restore the folder, then press Refresh. <button onClick={refresh}>Refresh</button></p>}
      {doubled.length > 0 && <p className="caution" role="alert">{doubled.join(', ')} {doubled.length === 1 ? 'stands' : 'stand'} more than once on the roadmap. Only the first row counts. Keep one row in the roadmap file and delete the others. If Compose writes the file, run <code>compose roadmap generate</code>.</p>}
      {structure.length > 0 && (
        <p className="caution" role="alert">
          {structure.slice(0, 5).map(({ code, reason, row, record, statuses }) => {
            if (reason === 'conflict') return `${code} has conflicting statuses in the roadmap (${statuses.map(statusWord).join(', ')}). Both copies have been kept. `;
            if (reason === 'written') return `${code} says ${statusWord(row)} in the written entry and ${statusWord(record)} in the record. Check the entry. `;
            if (reason === 'heading') return `${code} says ${statusWord(row)} in the heading and ${statusWord(record)} in the record. Check the heading. `;
            if (reason === 'invalid') return `${code} has an unknown status in the roadmap file. Its record says ${statusWord(record)}. `;
            const fault = reason === 'missing' ? 'has missing rows' : reason === 'duplicate' ? 'has extra rows' : 'has different sub-item statuses';
            return `${code} ${fault} in the roadmap file. `;
          })}
          Check the records with <code>compose roadmap check</code> before regenerating the file. <button onClick={refresh}>Refresh</button>
        </p>
      )}
      {stale.length > 0 && <p className="caution" role="alert">The roadmap file and the {stale.length === 1 ? 'record of one item' : `records of ${stale.length} items`} do not agree on the status. {stale.slice(0, 5).map(({ code, row, record }) => `${code}: ${statusWord(row)} in the file, ${statusWord(record)} in the record.`).join(' ')} {stale.length > 5 && <>All of them: <code>compose roadmap check</code>. </>}Compose uses the record. If the record is right, run <code>compose validate --fix --apply --fix-class=roadmap_status_rewrite</code> in the project folder. It changes only the status words in the file. If the file is right, set the status of the item in Compose. <button onClick={refresh}>Refresh</button></p>}
      {unread.length > 0 && <p className="caution" role="alert">The {unread.length === 1 ? 'record' : 'records'} of {unread.join(', ')} could not be read. Repair or restore {unread.length === 1 ? 'its file' : 'their files'} in the project folder, then press Retry. <button onClick={refresh}>Retry</button></p>}
      {missingStatus.length > 0 && <p className="caution" role="alert">Missing status under {missingStatus.join(', ')}. Add a status line such as <code>**Status:** PLANNED</code> under {missingStatus.length === 1 ? 'that heading' : 'each heading'} in the roadmap. <button onClick={refresh}>Refresh</button></p>}
      {!!data.projectWork.tableConflicts?.length && <p className="caution" role="alert">
        {data.projectWork.tableConflicts.slice(0, 5).map(({ code, heading, table }) =>
          <React.Fragment key={code}>{code} says {statusWord(heading)} in the heading and {statusWord(table)} in the table. </React.Fragment>)}
        Compose uses the heading when there is no feature record. Check both in the roadmap. <button onClick={refresh}>Refresh</button>
      </p>}
      {nameless > 0 && <p className="caution" role="alert">Could not read {nameless} roadmap {nameless === 1 ? 'entry' : 'entries'}. <button onClick={refresh}>Retry</button></p>}
      {!items.length && !unavailable && !absent.length && (shell?.onCreateFeature
        ? <p>Create your first feature to start tracking work on the roadmap.</p>
        : <div className="featureStart">
            <h3>Create your first feature</h3>
            <p>{shell?.checkingBrowser ? 'This computer is busy. Compose is still checking whether this is your own browser.' : 'Pair this browser to create features here.'} Or run this example in your project folder and refresh.</p>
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
