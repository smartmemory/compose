import React from 'react';
import { graphStatus } from './model.js';

export function FeatureLinks({ scope, index, choose, cycles, selected }) {
  return (
    <>
      {!!cycles.length && (
        <div className="rr-panel rr-pad rr-warn">
          Cycle detected ·{' '}
          {cycles.map((f) => (
            <button onClick={() => choose(f.id)} key={f.id}>
              {f.id}
            </button>
          ))}
        </div>
      )}
      <details className="rr-panel rr-pad">
        <summary>{scope.links.length} {scope.links.length === 1 ? 'link' : 'links'} as rows</summary>
        {scope.links.map((e) => (
          <div className="net-link-row" role="group" aria-label={e.to + ' depends on ' + e.from}
            key={JSON.stringify([e.to, e.from])}>
            <Endpoint id={e.to} {...{ index, choose, selected }} />
            <span>depends on</span>
            <Endpoint id={e.from} {...{ index, choose, selected }} />
          </div>
        ))}
      </details>
      <details className="rr-panel rr-pad">
        <summary>{scope.missing.length} unresolved links</summary>
        {scope.missing.map(([id, dep]) => (
          <button key={id + '>' + dep} onClick={() => choose(id)}>
            {id} requires {dep}
          </button>
        ))}
      </details>
      <details className="rr-panel rr-pad" open={!scope.links.length && !!scope.isolated.length}>
        <summary>{scope.isolated.length} items without mapped links</summary>
        <Unlinked key={scope.isolated[0]?.id} {...{ scope, choose }} />
      </details>
    </>
  );
}

function Endpoint({ id, index, choose, selected }) {
  const row = index.byId.get(id);
  return (
    <button aria-pressed={selected?.id === id} onClick={() => choose(id)}>
      <strong>{row.title || id}</strong>
      <small>{id} · {graphStatus(row)}</small>
    </button>
  );
}

function Unlinked({ scope, choose }) {
  const [limit, set] = React.useState(40);
  return (
    <>
      {scope.isolated.slice(0, limit).map((f) => (
        <button key={f.id} onClick={() => choose(f.id)}>
          {f.id} · {f.title}
        </button>
      ))}
      {limit < scope.isolated.length && <button onClick={() => set(limit + 40)}>Show more</button>}
    </>
  );
}
