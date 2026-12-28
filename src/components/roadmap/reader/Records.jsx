// Records and Program share filters, hierarchy and selection.
import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { EvidenceMatches } from './EvidenceMatches.jsx';
import { Status } from './Feature.jsx';
import { inspect, ancestors } from './navigation.js';
import { label, ownerSays, saidOf, shownOf, statusWord, unconfirmed } from './model.js';
import { recordType, recordTree, recordPage, pageSize } from './records.js';

export function Filters({ data, route, go, rows }) {
  const filter = (change) => go({ page: '', item: '', target: '', ...('group' in change ? { cluster: '' } : {}), ...change }, true);
  const types = new Set(data.features.map(recordType));
  if (data.features.some((row) => row.bug)) types.add('bug');
  if (route.recordType) types.add(route.recordType);
  return (
    <div className="rr-line rr-filters">
      <label className="rr-search">
        <Search />
        <input
          type="search"
          aria-label="Search roadmap"
          placeholder="Find an ID, title, task or unit"
          value={route.q || ''}
          onChange={(e) => filter({ q: e.target.value })}
        />
      </label>
      <select aria-label="Program group" value={route.group || ''} onChange={(e) => filter({ group: e.target.value })}>
        <option value="">All groups</option>
        {data.blocks.map((b) => (
          <option key={b.id} value={b.id}>
            {b.title}
          </option>
        ))}
      </select>
      <select aria-label="Item status" value={route.status || ''} onChange={(e) => filter({ status: e.target.value })}>
        <option value="">All statuses</option>
        {[...new Set(data.features.map(saidOf))].sort().map((s) => (
          <option key={s} value={s}>
            {statusWord(s)}
          </option>
        ))}
      </select>
      {types.size > 1 && (
        <select aria-label="Record type" value={route.recordType || ''}
          onChange={(e) => filter({ recordType: e.target.value })}>
          <option value="">All types</option>
          {[...types].sort().map((type) => <option key={type} value={type}>{label(type)}</option>)}
        </select>
      )}
      <span role="status">
        {rows.length.toLocaleString()} of {data.features.length.toLocaleString()} roadmap records
      </span>
      {(route.group || route.q || route.status || route.recordType) && (
        <button onClick={() => filter({ group: '', status: '', q: '' })}>Clear</button>
      )}
    </div>
  );
}

function RecordRow({ node, selected, go, toggle }) {
  const { row, depth, count, folded } = node;
  const Icon = folded ? ChevronRight : ChevronDown;
  return (
    <div className="rr-tree-row" style={{ paddingInlineStart: Math.min(depth, 3) * 14 }}>
      {!!count && (
        <button aria-expanded={!folded} aria-label={`Child items of ${row.id} (${count})`}
          onClick={() => toggle(row)}>
          <Icon />
        </button>
      )}
      <button className="rr-record" data-rm={row.id} aria-pressed={row.id === selected?.id}
        onClick={() => inspect(go, row.id)}>
        <span>
          <small>{row.id} · {label(recordType(row))}{row.bug && recordType(row) !== 'bug' && ' · Bug'}</small>
          <strong>{row.title}</strong>
          {row.ownerSays && <small className="rr-warn">{unconfirmed(row) ? 'Not confirmed' : 'Out of date here'} · {ownerSays(row)}</small>}
          {row.itemParent && <small>Parent · {row.itemParent}</small>}
        </span>
        <Status value={shownOf(row)} id={row.id} />        <small>{row.depends_on.length} required</small>
      </button>
    </div>
  );
}

export function Records({ rows, route, go, selected, data, index }) {
  const [collapsed, setCollapsed] = useState(() => new Set());
  const visible = useMemo(() => {
    const folded = new Set(collapsed);
    for (const parent of ancestors(index, selected)) folded.delete(parent.id);
    return recordTree(rows, folded);
  }, [rows, collapsed, index, selected]);
  const page = recordPage(visible, route);
  const pages = Math.ceil(visible.length / pageSize);
  const block = data.blocks.find((b) => b.id === route.group);
  function toggle(row) {
    const next = new Set(collapsed);
    if (ancestors(index, selected).includes(row)) {
      go({ item: row.id, target: '' });
      next.add(row.id);
    } else if (!next.delete(row.id)) next.add(row.id);
    setCollapsed(next);
  }
  const jump = (page) => go({ page, item: visible[page * pageSize].row.id, target: '' });
  return (
    <>
      {block && (
        <div className="rr-pad">
          <button onClick={() => go({ group: '', tab: 'map', page: '', q: '', status: '', item: '', target: '' })}>
            ‹ Program
          </button> / {block.title}
        </div>
      )}
      <EvidenceMatches data={data} index={index} route={route} go={go} hasFeatures={!!rows.length} />
      {!rows.length && !route.q?.trim() && <p className="rr-pad">No matching items. Try clearing the filters.</p>}
      {visible.length < rows.length && (
        <button onClick={() => setCollapsed(new Set())}>Show {rows.length - visible.length} collapsed items</button>
      )}
      {visible.slice(page * pageSize, (page + 1) * pageSize).map((node) =>
        <RecordRow key={node.row.id} {...{ node, selected, go, toggle }} />
      )}
      {pages > 1 && (
        <div className="rr-line rr-pad rr-between">
          <button disabled={!page} onClick={() => jump(page - 1)}>Previous</button>
          {page + 1} / {pages}
          <button disabled={page + 1 >= pages} onClick={() => jump(page + 1)}>Next</button>
        </div>
      )}
    </>
  );
}
