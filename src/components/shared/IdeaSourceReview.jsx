import React, { useMemo, useState } from 'react';
import './idea-source-review.css';

const pageSize = 20;
const color = ['#629ffc', '#44bd9d', '#f0a664', '#b28afb'];
const label = row => row.section || 'Other';

export default function IdeaSourceReview({ review, refresh, initialId, children }) {
  const [search, setSearch] = useState(initialId ?? '');
  const [section, setSection] = useState('');
  const [repeats, setRepeats] = useState(false);
  const [page, setPage] = useState(0);
  const { rows, distinct, repeated, blocked } = review;
  const sections = useMemo(() => {
    const counts = new Map();
    for (const row of rows) counts.set(label(row), (counts.get(label(row)) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]);
  }, [rows]);
  const query = search.trim().toLowerCase();
  const exact = /^idea-\d+$/.test(query);
  const found = rows.filter(row =>
    (!section || section === label(row)) && (!repeats || row.repeated) &&
    (exact ? row.ids.includes(query.toUpperCase()) : (row.ids.join(' ') + ' ' + row.title).toLowerCase().includes(query)));
  const start = page * pageSize;
  function show(id) {
    setPage(0);
    setSection('');
    setRepeats(false);
    setSearch(id);
  }
  return (
    <section className="idea-review" aria-label="Ideabox source">
      <header>
        <strong>Ideabox · Source review</strong>
        <button type="button" onClick={refresh}>Refresh</button>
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
              <b>{row.ids.join(' + ')}</b> · {label(row)} · Line {row.line}
              {row.repeated && <button onClick={() => show(row.id)}>Compare {row.id}</button>}
            </div>
            {row.title}
          </li>
        ))}
      </ol>
    </section>
  );
}
