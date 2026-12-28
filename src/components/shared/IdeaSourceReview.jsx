import React, { useMemo, useState } from 'react';
import { useWorkspaceRead } from '../roadmap/reader/useReader.js';
import { featureHref } from '../vision/ideaLinks.js';
import './idea-source-review.css';

const pageSize = 20;
const color = ['#629ffc', '#44bd9d', '#f0a664', '#b28afb'];
const label = row => row.section || 'Other';

export default function IdeaSourceReview({ workspace, review, refresh, initialId, children }) {
  const [search, setSearch] = useState(initialId ?? '');
  const [section, setSection] = useState('');
  const [repeats, setRepeats] = useState(false);
  const [page, setPage] = useState(0);
  const [checking, setChecking] = useState(false);
  const [issue, setIssue] = useState('');
  const { data, error } = useWorkspaceRead(workspace, checking
    ? '/api/ideabox/claims?source=' + encodeURIComponent(review.revision) : null);
  const matches = useMemo(() => {
    if (!checking || !data || data.workspace !== workspace || data.source !== review.revision) return null;
    const { items } = data;
    const counts = new Map();
    for (const item of items) {
      for (const reason of item.reasons) counts.set(reason, (counts.get(reason) ?? 0) + 1);
    }
    return {
      byId: new Map(items.map(item => [item.id, item])),
      flagged: items.filter(item => item.reasons.length).length,
      counts: [...counts].sort((a, b) => b[1] - a[1]),
    };
  }, [checking, data, review, workspace]);
  const { rows, distinct, repeated, blocked } = review;
  const sections = useMemo(() => {
    const counts = new Map();
    for (const row of rows) counts.set(label(row), (counts.get(label(row)) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]);
  }, [rows]);
  const query = search.trim().toLowerCase();
  const exact = /^idea-\d+$/.test(query);
  const found = rows.filter(row =>
    (!matches || !issue || row.ids.some(id => matches.byId.get(id).reasons.includes(issue))) &&
    (!section || section === label(row)) && (!repeats || row.repeated) &&
    (exact ? row.ids.includes(query.toUpperCase()) : (row.ids.join(' ') + ' ' + row.title).toLowerCase().includes(query)));
  const start = page * pageSize;
  function show(id) {
    setPage(0);
    setSection('');
    setIssue('');
    setRepeats(false);
    setSearch(id);
  }
  return (
    <section className="idea-review" aria-label="Ideabox source">
      <header>
        <strong>Ideabox · Source review</strong>
        {workspace && <button type="button" aria-pressed={checking} onClick={() => {
          setChecking(!checking); setIssue(''); setPage(0);
        }}>{checking ? 'Close comparison' : 'Check roadmap'}</button>}
        <button type="button" onClick={() => {
          setChecking(false); setIssue(''); setPage(0); refresh();
        }}>Refresh</button>
        {children}
      </header>
      <p role="status">{blocked
        ? 'Import blocked. Some headings could not be matched safely. Review the source before editing.'
        : 'These headings come from the original file. Adding an idea will import the file first.'}</p>
      <p>Read-only · {rows.length.toLocaleString('en-US')} headings · {distinct} distinct leading IDs · {repeated} repeated IDs</p>
      <div className="idea-sections" aria-hidden="true">
        {sections.map(([name, n], i) => <span key={name} style={{ flex: n, background: color[i % color.length] }} />)}
      </div>
      <div className="idea-filters" role="group" aria-label="Source sections">
        {sections.map(([name, n], i) => <button key={name} aria-pressed={section === name}
          onClick={() => { setPage(0); setSection(section === name ? '' : name); }}>
          <i style={{ background: color[i % color.length] }} />{name} ({n})
        </button>)}
      </div>
      {checking && !matches && <p role="status">{error || (data
        ? 'Workspace changed. Refresh Ideas before comparing.' : 'Reading roadmap…')}</p>}
      {matches && <>
        <p>{matches.flagged} IDs need review · {workspace} · {new Date(data.at).toLocaleString()}</p>
        <div className="idea-filters" role="group" aria-label="Review reasons">
          {matches.counts.map(([reason, count]) => <button key={reason} aria-pressed={issue === reason}
            onClick={() => { setIssue(issue === reason ? '' : reason); setPage(0); }}>
            {reason} ({count})
          </button>)}
        </div>
        <p className="idea-note">Checking this workspace only. An ID can have several issues. A matching feature code alone cannot prove a promotion.</p>
        {data.archive === 'unavailable' && <p role="status">Archive unavailable. Missing codes may still have historical entries.</p>}
        {data.archive === 'unconfigured' && <p className="idea-note">No archive is configured for these targets.</p>}
      </>}
      <div className="idea-filters">
        <input type="search" aria-label="Find a source heading" placeholder="Find an ID or title"
          value={search} onChange={e => { setPage(0); setSearch(e.target.value); }} />
        {repeated > 0 && <button aria-pressed={repeats}
          onClick={() => { setPage(0); setRepeats(!repeats); }}>Repeated IDs</button>}
        <button onClick={() => show('')}>Reset</button>
      </div>
      <nav aria-label="Source pages">
        <span aria-live="polite">{found.length
          ? (start + 1) + '–' + Math.min(start + pageSize, found.length) + ' of ' + found.length
          : 'No headings match'}</span>
        <button disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
        <button disabled={start + pageSize >= found.length} onClick={() => setPage(page + 1)}>Next</button>
      </nav>
      <ol start={start + 1}>
        {found.slice(start, start + pageSize).map(row => (
          <li key={row.line}>
            <div>
              <b>{row.ids.join(' + ')}</b> · {label(row)}
              {row.receipt ? ' · Promotion reference' : row.status && ' · ' + row.status} · Line {row.line}
              {row.ids.map(id => (matches ? matches.byId.get(id).entries.length + matches.byId.get(id).receipts.length > 1
                : id === row.id && row.repeated) && <button key={id} onClick={() => show(id)}>Compare {id}</button>)}
            </div>
            {row.title}
            {matches && row.ids.map(id => {
              const item = matches.byId.get(id);
              const targets = item.targets.filter(target => row.targets?.includes(target.code));
              if (!item.reasons.length && !targets.length) return null;
              return <div key={id} className="idea-check">
                {row.ids.length > 1 && <b>{id}</b>}
                {item.reasons.filter(reason => !reason.startsWith('Archive ')).map(reason => <span key={reason}>{reason}</span>)}
                {targets.map(t => t.state === 'found'
                  ? <a key={t.code} href={'/' + featureHref({ workspace }, t.id)}>{t.id} · {t.status}{t.linked ? ' · Links back' : ' · Code match'}</a>
                  : t.history ? <ArchiveClaim key={t.code} target={t} id={id} />
                  : <span key={t.code}>{t.code} · {t.state}</span>)}
              </div>;
            })}
          </li>
        ))}
      </ol>
    </section>
  );
}

function ArchiveClaim({ target, id }) {
  const { file, line, status, mention, truncated } = target.history;
  return (
    <details className="idea-archive">
      <summary>{target.code} · Archived · {status}</summary>
      <p>{mention ? <>Mentions <b>{id}</b> on line {mention}.</> :
        <>Code match only. {truncated ? 'Only part of this entry was checked.' : 'No mention of this idea ID in the entry.'}</>}</p>
      <p>{file} · Entry starts on line {line}</p>
      <p>Historical evidence only. Check the original before linking the idea.</p>
    </details>
  );
}
