import React from 'react';
import { Maximize2, X } from 'lucide-react';
import { label, stamp } from './model.js';
import { useRead } from './useReader.js';
import './combined.css';

export function CombinedRoadmap(ctx) {
  const { workspace, data } = ctx;
  const result = useRead(workspace, '/composition?cut=' + encodeURIComponent(data.cut));
  if (result.error) return <p role="status">Combined roadmap unavailable. {result.error}</p>;
  if (!result.data?.workspaces.length) return null;
  return <Combination {...ctx} family={result.data} />;
}

function Branch({ item, open, active }) {
  const { total, blocked, done, uncertain, unavailable } = item.rollup;
  const counts = [done, total - blocked - done - uncertain, blocked, uncertain];
  return (
    <button className="rc-branch" data-rm={'branch-' + item.id} aria-pressed={active} onClick={() => open(item.id)}>
      <span>{item.id}</span>
      {item.unavailable ? (
        <span>Unavailable</span>
      ) : (
        <>
          <span className="rr-meter" aria-hidden="true">
            {counts.map((n, i) => (
              <i key={i} style={{ width: (total ? (100 * n) / total : 0) + '%' }} />
            ))}
          </span>
          <span>
            {done} of {total} done{blocked ? ' · ' + blocked + ' blocked' : ''}
            {uncertain ? ' · ' + uncertain + ' to check' : ''}
            {unavailable ? ' · partial' : ''}
          </span>
        </>
      )}
    </button>
  );
}
export function Combination({ family, route, go }) {
  const { root, workspaces, issues } = family;
  const index = new Map(workspaces.map((w) => [w.id, w]));
  const current = index.get(route.branch || root);
  const modal = React.useRef(null);
  const trigger = React.useRef(null);
  const [expanded, expand] = React.useState(false);
  const open = (branch, record = '') => go({ branch, record, match: '', part: '' });
  const query = route.match?.trim().toLowerCase();
  const unclassified = current?.unclassified ?? [];
  const visible = [...(current?.rows ?? []), ...unclassified];
  const rows = visible.filter(
    (r) => !query || [r.id, r.title, r.group, r.status].join(' ').toLowerCase().includes(query),
  );
  const page = Math.max(0, Math.min(Number.parseInt(route.part, 10) || 0, Math.ceil(rows.length / 8) - 1));
  const record = visible.find((r) => r.id === route.record);
  const body = (
    <>
      <div className="rr-line rr-between">
        <h3>Combined roadmap</h3>
        {expanded ? (
          <button onClick={() => modal.current.close()}>
            <X size={15} /> Close
          </button>
        ) : (
          <button
            ref={trigger}
            onClick={() => {
              expand(true);
              modal.current.showModal();
            }}
          >
            <Maximize2 size={15} /> Expand
          </button>
        )}
      </div>
      <p>Totals include child roadmaps. Shared workspaces count once. Select a workspace to inspect its records.</p>
      <div className="rc-layout">
        <nav aria-label="Combined roadmaps">
          {workspaces.map((item) => (
            <Branch key={item.id} item={item} open={open} active={current === item} />
          ))}
        </nav>
        <div className="rc-detail">
          {!current ? (
            <p role="status">
              This workspace is no longer linked. <button onClick={() => open(root)}>Return to {root}</button>
            </p>
          ) : (
            <>
              <div className="rr-line">
                <strong>{current.id}</strong>
                {current.at && <small>Read {stamp(current.at)}</small>}
              </div>
              {current.children.length > 0 && (
                <div className="rr-line">
                  Includes{' '}
                  {current.children.map((id) => (
                    <button key={id} onClick={() => open(id)}>
                      {id}
                    </button>
                  ))}
                </div>
              )}
              {current.unavailable ? (
                <p role="status">No current roadmap reading. Open this workspace separately and refresh.</p>
              ) : (
                <>
                  <div className="rr-line rr-between">
                    <strong>
                      {unclassified.length
                        ? 'Parent records'
                        : current.children.length
                          ? 'Integration items'
                          : 'Local records'}{' '}
                      · {rows.length}
                    </strong>
                    <input
                      type="search"
                      aria-label="Find a workspace record"
                      placeholder="Find a record…"
                      value={route.match || ''}
                      onChange={(e) => go({ match: e.target.value, part: '', record: '' }, true)}
                    />
                  </div>
                  {!!unclassified.length && (
                    <small>
                      {current.rows.length} integration items · {unclassified.length} awaiting classification, excluded
                      from totals
                    </small>
                  )}
                  {route.record &&
                    (record ? (
                      <section className="rc-record">
                        <div className="rr-line rr-between">
                          <b>
                            {record.id} · {label(record.status)}
                          </b>
                          <button onClick={() => go({ record: '' })}>Close record</button>
                        </div>
                        <small>
                          {record.group} · {record.source}
                        </small>
                        {unclassified.includes(record) && (
                          <p className="rr-warn">
                            Ownership unresolved. Check whether this belongs here or links to a child workspace.
                          </p>
                        )}
                        {record.note && <p className="rr-warn">{record.note}</p>}
                        <p>{record.title}</p>
                        {record.uncertain && <p className="rr-warn">Check the source record before planning.</p>}
                        {record.depends_on.length > 0 && (
                          <div className="rr-line">
                            Depends on{' '}
                            {record.depends_on.map((id) =>
                              visible.some((r) => r.id === id) ? (
                                <button key={id} onClick={() => open(current.id, id)}>
                                  {id}
                                </button>
                              ) : (
                                <span key={id}>{id} · outside this view</span>
                              ),
                            )}
                          </div>
                        )}
                      </section>
                    ) : (
                      <p role="status">This reference has no matching record in {current.id}.</p>
                    ))}
                  {rows.slice(page * 8, page * 8 + 8).map((r) => (
                    <button
                      className="rc-item"
                      key={r.id}
                      data-rm={'child-' + r.id}
                      aria-pressed={record === r}
                      onClick={() => go({ record: r.id })}
                    >
                      <span>
                        {r.id} · {r.title}
                      </span>
                      <span>
                        {unclassified.includes(r)
                          ? 'Check ownership'
                          : r.uncertain
                            ? label(r.status) + ' · Check source'
                            : label(r.status)}
                      </span>
                    </button>
                  ))}
                  {rows.length > 8 && (
                    <div className="rr-line">
                      <button disabled={!page} onClick={() => go({ part: String(page - 1), record: '' })}>
                        Previous
                      </button>
                      {page + 1} / {Math.ceil(rows.length / 8)}
                      <button
                        disabled={(page + 1) * 8 >= rows.length}
                        onClick={() => go({ part: String(page + 1), record: '' })}
                      >
                        Next
                      </button>
                    </div>
                  )}
                  {!!current.links.length && (
                    <details className="rc-links">
                      <summary>
                        {current.links.length} links to child records ·{' '}
                        {current.links.filter((l) => l.drift || !l.status).length} to check
                      </summary>
                      {current.links.map((l) => (
                        <div className="rr-line" key={l.code}>
                          <button onClick={() => open(l.workspace, l.code)}>
                            {l.workspace} / {l.code}
                          </button>
                          <span>{l.status ? label(l.status) : 'Unresolved'}</span>
                          {l.drift && <span className="rr-warn">Parent says {label(l.recorded)}</span>}
                        </div>
                      ))}
                    </details>
                  )}
                  {current.excluded > 0 && <small>{current.excluded} source entries excluded from these totals.</small>}
                </>
              )}
            </>
          )}
        </div>
      </div>
      {issues.length > 0 && (
        <details>
          <summary>{issues.length} membership checks need attention</summary>
          {issues.map((i, n) => (
            <p key={n}>
              {i.workspace} {i.code} · {i.reason}
            </p>
          ))}
        </details>
      )}
    </>
  );
  return (
    <section className="rc rr-panel rr-pad" aria-label="Roadmap composition">
      {!expanded && body}
      <dialog
        ref={modal}
        aria-label="Expanded combined roadmap"
        onClose={() => {
          expand(false);
          requestAnimationFrame(() => trigger.current?.focus());
        }}
      >
        {expanded && body}
      </dialog>
    </section>
  );
}
