import React from 'react';

export function flowSources(nodes, edges, at) {
  const items = nodes.map(n => ({
    id: n.id, label: n.title, value: n.value, source: n.src,
    basis: n.value === null ? 'Unknown' : n.derived ? 'Derived' : 'Recorded',
  }));
  for (const edge of edges) items.push({
    id: edge.id, label: at[edge.from].title + ' → ' + at[edge.to].title, value: edge.count, source: edge.src,
    basis: edge.count === null ? 'Unknown' : edge.kind === 'derived' ? 'Derived' : 'Recorded',
  });
  return new Map(items.map(item => [item.id,item]));
}

export function FlowSources({ items, selected }) {
  return <>
    <div role="status" className="text-xs [overflow-wrap:anywhere]">
      {selected && <div className="rounded-md bg-muted p-2">
        <strong>{selected.label} · {selected.value ?? 'Not reported'} · {selected.basis}</strong>
        <div className="text-muted-foreground">{selected.source}</div>
      </div>}
    </div>
    <details className="flow-sources text-xs">
      <summary className="cursor-pointer py-2 font-medium text-primary">View flow as rows and check sources</summary>
      <table className="w-full table-fixed text-left" aria-label="Flow sources">
        <thead><tr><th>Stage or connection</th><th>Value</th><th>Source</th></tr></thead>
        <tbody>{[...items.values()].map(item => (
          <tr key={item.id} className={selected === item ? 'bg-muted' : ''}>
            <th scope="row">{item.label}</th>
            <td>{item.value ?? 'Not reported'}</td>
            <td><strong>{item.basis}</strong> · {item.source}</td>
          </tr>
        ))}</tbody>
      </table>
    </details>
  </>;
}
