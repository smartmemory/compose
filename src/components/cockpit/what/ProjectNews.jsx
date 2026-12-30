/** Project Home shows its own landing receipts even when there are no tracker items. */
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, GitMerge, RefreshCw } from 'lucide-react';
import { useWorkspace } from '../../../contexts/WorkspaceContext.jsx';
import { refreshUnitIndex, useUnitIndex } from '../../../lib/useUnitIndex.js';
import EntityLink from '../../shared/EntityLink.jsx';
import { useVisit } from './useVisit.js';
import { projectVisit, readBoundary } from './whatRules.js';
import { projectNews } from './landingReport.js';
import './project-news.css';

const pageSize = 24;
const stamp = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit',
});

export default function ProjectNews({ onNavigate }) {
  const { workspace } = useWorkspace();
  if (!workspace?.root || !workspace.id) return null;
  return <ProjectRead key={workspace.root} id={workspace.id} root={workspace.root} onNavigate={onNavigate} />;
}

function ProjectRead({ id, root, onNavigate }) {
  const source = useUnitIndex(id);
  const visit = projectVisit(root);
  const { after, shown } = useVisit(visit);
  const seen = useMemo(() => readBoundary(visit, after), [visit, after]);
  const news = useMemo(() => projectNews(source, id, after, seen), [source, id, after, seen]);

  useEffect(() => {
    if (after !== null && document.visibilityState !== 'hidden') refreshUnitIndex(after);
  }, [id, root, after]);
  useEffect(() => {
    if (news.covers && document.visibilityState !== 'hidden') shown(news.covers, news.boundary);
  }, [root, news, shown]);

  if (news.disconnected) return null;
  const loading = news.loading || news.updating;
  return <section className="project-news" aria-label="Project landings">
    {loading || news.why ? <div className="pn-heading">
      <span role="status">{news.why ?? 'Checking project landings…'}</span>
      {!news.loading && <button type="button" onClick={() => refreshUnitIndex(Date.now())}><RefreshCw />Retry</button>}
    </div> : <LandingRows key={JSON.stringify([root, after])} rows={news.rows} latest={news.latest} onNavigate={onNavigate} />}
  </section>;
}

function LandingRows({ rows, latest, onNavigate }) {
  const [expanded, setExpanded] = useState(false);
  const button = useRef(null);
  const list = useId();
  const count = rows ? rows.length + ' landed since your last visit'
    : (latest ? 'Latest landing' : 'Landings') + ' · no earlier visit recorded';

  const label = <span data-testid="what-count-landed" data-known={rows !== null}>{count}</span>;
  const close = e => {
    if (expanded && e.key === 'Escape') {
      e.stopPropagation();
      setExpanded(false);
      button.current?.focus();
    }
  };
  return <div onKeyDown={close}>
    <div className="pn-heading">
      <GitMerge aria-hidden="true" />
      {rows?.length > 1 ? <button type="button" ref={button} aria-controls={list}
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{label}<ChevronDown /></button> : label}
      {onNavigate && <button className="pn-more" type="button" onClick={() => onNavigate('process')}>
        Learning <ArrowUpRight />
      </button>}
    </div>
    <Records key={String(expanded)} list={list} rows={rows} latest={latest} expanded={expanded} />
    {rows?.length > 1 && !expanded && <button type="button" className="pn-show" aria-controls={list}
      onClick={() => { setExpanded(true); button.current?.focus(); }}>{rows.length > pageSize ? 'Browse all landings' : 'Show ' + (rows.length - 1) + ' more'}</button>}
  </div>;
}

// A project may have thousands of landings since the previous visit.
// Search every matching receipt, but mount only the visible page.
function Records({ rows, latest, expanded, list }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const browse = expanded && rows?.length > pageSize;
  const matches = useMemo(() => {
    if (!rows) return latest ? [latest] : [];
    const words = query.trim().toLowerCase();
    if (!browse || !words) return rows;
    return rows.filter(r => [r.lane, r.id, r.title].join(' ').toLowerCase().includes(words));
  }, [rows, latest, query, browse]);
  const offset = browse ? Math.min(page * pageSize, Math.max(0, Math.ceil(matches.length / pageSize) - 1) * pageSize) : 0;
  const visible = matches.slice(offset, offset + (expanded ? pageSize : 1));
  return <>
    {browse && <div className="pn-filters">
      <input type="search" aria-label="Filter landings" placeholder="Title, unit or lane" value={query}
        onChange={e => { setQuery(e.target.value); setPage(0); }}
        onKeyDown={e => {
          if (e.key === 'Escape' && query) { e.stopPropagation(); e.preventDefault(); setQuery(''); setPage(0); }
        }} />
      <span role="status">{matches.length ? (offset + 1) + '–' + (offset + visible.length) + ' of ' + matches.length : 'No matching landings'}</span>
      <button type="button" aria-label="Newer landings" disabled={!offset}
        onClick={() => setPage(offset / pageSize - 1)}><ChevronLeft /></button>
      <button type="button" aria-label="Older landings" disabled={offset + pageSize >= matches.length}
        onClick={() => setPage(offset / pageSize + 1)}><ChevronRight /></button>
    </div>}
    {rows?.length || latest ? <ol key={JSON.stringify([offset, query])} id={list} className="pn-list" hidden={!visible.length}>
      {visible.map(row => <li key={row.key}>
        <div><strong>{row.title || row.id}</strong>
          <div className="pn-context">
            <span>{row.lane}</span>
            {row.shared ? <span>{row.id} · ID shared by multiple records</span>
              : <EntityLink kind="unit" id={row.id} label={row.title ? row.id : 'Open record'} />}
          </div>
        </div>
        <time dateTime={new Date(row.at).toISOString()}>{stamp.format(row.at)}</time>
      </li>)}
    </ol> : null}
  </>;
}
