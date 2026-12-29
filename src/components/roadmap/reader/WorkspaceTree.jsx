import React from 'react';
import { shownOf, statusWord } from './model.js';
import { childLink } from './shortlist.js';

// Walk only declared membership. Keep a repeated workspace at its shallowest
// level, with all other parents named. A cycle cannot recurse indefinitely.
function tree(root, index) {
  const queue = [root],
    parents = new Map(),
    included = new Map([[root, []]]);
  for (const id of queue) {
    for (const child of index.get(id)?.children ?? []) {
      if (!index.has(child)) continue;
      if (!parents.has(child)) parents.set(child, []);
      parents.get(child).push(id);
      if (included.has(child)) continue;
      included.set(child, []);
      included.get(id).push(child);
      queue.push(child);
    }
  }
  return { included, parents };
}

export function workspaceMatches(index, id, query) {
  const results = [];
  const ids = query ? tree(id, index).included.keys() : [id];
  for (const workspace of ids) {
    const branch = index.get(workspace);
    if (!branch) continue;
    for (const rows of [branch.rows, branch.unclassified]) {
      for (const row of rows ?? []) {
        if (!query || [workspace, row.id, row.title, row.group, shownOf(row)].join(' ').toLowerCase().includes(query))
          results.push({ workspace, row, unclassified: rows === branch.unclassified });
      }
    }
  }
  return results;
}

function Branch({ item, open, active, shared }) {
  const { total, blocked, done, uncertain, unavailable } = item.rollup;
  const summary = item.unavailable
    ? 'Unavailable'
    : [
        item.portfolioOnly && 'Planning only',
        done + ' of ' + total + ' done',
        blocked && blocked + ' blocked',
        uncertain && uncertain + ' to check',
        unavailable && 'partial',
      ]
        .filter(Boolean)
        .join(' · ');
  const counts = [done, total - blocked - done - uncertain, blocked, uncertain];
  return (
    <button
      className="rc-branch"
      aria-label={[item.id, shared.length && 'Also in ' + shared.join(', '), summary].filter(Boolean).join(' · ')}
      data-rm={'branch-' + item.id}
      aria-pressed={active}
      onClick={() => open(item.id)}
    >
      <span>{item.id}</span>
      {!!shared.length && <small>Also in {shared.join(', ')}</small>}
      {item.unavailable ? (
        <span>Unavailable</span>
      ) : (
        <>
          <span className="rr-meter" aria-hidden="true">
            {counts.map((n, i) => (
              <i key={i} style={{ width: (total ? (100 * n) / total : 0) + '%' }} />
            ))}
          </span>
          <span>{summary}</span>
        </>
      )}
    </button>
  );
}

export function WorkspaceTree({ root, index, current, open, independent }) {
  if (independent) return (
    <nav aria-label="Independent roadmaps">
      <ul>{[...index.values()].map(item => <li key={item.id}>
        <Branch item={item} open={open} active={current === item} shared={[]} />
      </li>)}</ul>
    </nav>
  );
  const { included, parents } = tree(root, index);
  function branch(id, depth, parent) {
    const item = index.get(id);
    if (!item) return null;
    const children = included.get(id);
    return (
      <li key={id}>
        <Branch
          item={item}
          open={open}
          active={current === item}
          shared={(parents.get(id) ?? []).filter((p) => p !== parent)}
        />
        {!!children.length && (
          <ul className={depth < 3 ? 'rc-group' : ''}>{children.map((child) => branch(child, depth + 1, id))}</ul>
        )}
      </li>
    );
  }
  return (
    <nav aria-label="Combined roadmaps">
      <ul>{branch(root, 0)}</ul>
    </nav>
  );
}

export function Requirement({ id, current, visible, open }) {
  const link = childLink(current, id);
  if (link?.ambiguous) return <span>{id} · More than one project matches</span>;
  if (link)
    return (
      <button data-rm={'requirement-' + link.workspace + '-' + id} onClick={() => open(link.workspace, link.id ?? link.code)}>
        {link.workspace} / {id} · {link.status ? statusWord(link.status) : 'Unresolved'}
      </button>
    );
  if (visible.some((row) => row.id === id))
    return (
      <button data-rm={'requirement-' + id} onClick={() => open(current.id, id)}>
        {id}
      </button>
    );
  return <span>{id} · outside this view</span>;
}

export function Dependents({ graph, id, open }) {
  const next = graph.next.get(id);
  if (!next?.length) return null;
  return (
    <div key={id} className="rc-impact" role="group" aria-label="Direct dependents">
      <strong>Direct dependents · {next.length}</strong>
      <small>In the roadmaps shown here</small>
      <div className="rc-impact-list">
        {next.map(key => {
          const row = graph.byId.get(key);
          return (
            <button key={key} data-rm={'dependent-' + key} onClick={() => open(row.workspace, row.localId)}>
              <span>{row.localId.startsWith(row.workspace + ':') ? row.localId : key}</span>
              <small>{row.uncertain ? 'Check source' : row.release ? 'Release hold' : statusWord(shownOf(row))}</small>
              <span>{row.title}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
