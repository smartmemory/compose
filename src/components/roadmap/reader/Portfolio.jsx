import React from 'react';
import { Boxes, FolderGit2, FileText, Folder } from 'lucide-react';
import { label } from './model.js';

const icons = { repo: FolderGit2, folder: Folder, file: FileText };

// Product context stays separate from the prerequisite lines on the map.
export function Portfolio({ portfolio, drill, names: allProducts }) {
  const { products, projects } = portfolio;
  const names = new Map((allProducts ?? products).map((p) => [p.id, p.name]));
  return (
    <section aria-label="Products and projects" className="rr-products">
      {products.map((product) => (
        <article className="rr-panel rr-pad" key={product.id}>
          <div className="rr-line">
            <Boxes />
            <h3>{product.name}</h3>
          </div>
          <small>Root · {product.root}</small>
          {product.uses.length > 0 && <p>Uses {product.uses.map((id) => names.get(id)).join(', ')}</p>}
          {projects
            .filter((p) => p.product === product.id)
            .map((p) => (
              <div key={p.id} className="rr-line rr-between">
                <button onClick={() => drill(p.id)} title={'Explore project ' + p.id}>
                  {p.name} →
                </button>
                <details>
                  <summary>
                    {p.resources.length} {p.resources.length === 1 ? 'resource' : 'resources'}
                  </summary>
                  {p.resources.map(({ kind, path }) => {
                    const Icon = icons[kind];
                    return (
                      <small key={kind + path}>
                        <Icon /> {label(kind)} · {path}
                      </small>
                    );
                  })}
                </details>
              </div>
            ))}
        </article>
      ))}
    </section>
  );
}

// This screen has no observation feed. Only show the requirement the project actually declared.
export function Conditions({ row, open }) {
  return (
    <>
      {!!row.suggestions?.length && (
        <div className="rr-inset">
          <strong>Suggested first</strong>
          <small>Optional for planning</small>
          {row.suggestions.map((id) => (
            <button key={id} onClick={() => open(id)}>
              {id}
            </button>
          ))}
        </div>
      )}
      {!!row.build_requirements?.length && (
        <div className="rr-inset">
          <strong>Execution requirements</strong>
          <small>Declared only · No check results in this snapshot</small>
          {row.build_requirements.map((r) => (
            <p key={JSON.stringify(r)}>
              {label(r.stage)} · {[r.product, r.project].filter(Boolean).join(' / ')}
              <small>
                {r.kind.toUpperCase()} · {r.name} {r.constraint}
              </small>
            </p>
          ))}
        </div>
      )}
    </>
  );
}

// These are declared assignments. The activity view supplies live attempt evidence separately.
export function Assignments({ execution, row }) {
  const links = execution?.assignments?.filter((a) => a.project === row.project && a.code === row.code);
  if (!links?.length) return null;
  const name = (list, id) => list?.find((r) => r.id === id)?.name ?? id;
  return (
    <section className="rr-inset" aria-label="Work assignments">
      <strong>Work assignments</strong>
      {links.map(({ workstream, lane, work }) => (
        <p key={JSON.stringify([workstream, lane, work])}>
          {work && <b>{work}</b>}
          {workstream && <small>Workstream · {name(execution.workstreams, workstream)}</small>}
          {lane && <small>Lane · {name(execution.lanes, lane)}</small>}
        </p>
      ))}
    </section>
  );
}
