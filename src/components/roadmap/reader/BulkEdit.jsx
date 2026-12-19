import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, GitBranch, Pencil, Undo2 } from 'lucide-react';
import { post, useCommand } from './useRoadmapCommand.js';
import { label } from './model.js';
import { parallelAddress, pickedIds } from './navigation.js';
import './bulk.css';

const names = { priority: 'Priority', class: 'Work class', commitment: 'Plan', status: 'Status', parent: 'Parent' };
const priorities = ['P0', 'P1', 'P2', 'P3', 'HIGH', 'MEDIUM', 'LOW'];
const classes = ['code', 'plan/doc', 'fix', 'review', 'merge'];
function display(key, value) {
  if (value == null) return 'None';
  if (key === 'commitment') return value === 'active' ? 'Active plan' : 'Backlog';
  if (key === 'status') return value === 'PLANNED' ? 'Not started' : label(value);
  return value;
}

function Preview({ report }) {
  return (
    <>
      <p>{report.reason}</p>
      <small>
        {report.project} · {report.changes.length} changing · {report.skipped.length} unchanged
      </small>
      <ul className="bulk-changes">
        {report.changes.map(({ code, before, after }) => (
          <li key={code}>
            <b>{code}</b> {before.title}
            {Object.keys(names)
              .filter((key) => before[key] !== after[key])
              .map((key) => (
                <div className="rr-line" key={key}>
                  <small>{names[key]}</small>
                  {display(key, before[key])}
                  <ArrowRight aria-label="to" />
                  <strong>{display(key, after[key])}</strong>
                </div>
              ))}
          </li>
        ))}
      </ul>
      {report.skipped.length > 0 && (
        <details>
          <summary>Unchanged items</summary>
          {report.skipped.join(', ')}
        </details>
      )}
      <small>Approval saves one change to roadmap history. It does not launch work.</small>
    </>
  );
}

function Editor({ data, rows, undo, close, refresh }) {
  const dialog = useRef(null);
  const [state, run, clear] = useCommand();
  const [priority, setPriority] = useState('');
  const [workClass, setClass] = useState('');
  const [action, setAction] = useState('');
  const [parent, setParent] = useState('');
  const [reason, setReason] = useState('');
  const project = undo?.project ?? rows[0].project;
  const parents = data.features.filter((f) => f.project === project && f.itemLevel === 'initiative' && !f.archived);
  const values = {
    ...(priority && { priority: priority === 'unset' ? null : priority }),
    ...(workClass && { class: workClass }),
    ...(action === 'active' && { commitment: 'active' }),
    ...(action === 'park' && { status: 'PARKED' }),
    ...(parent && { parent: parent === 'none' ? null : parent }),
  };
  const preview = () =>
    run(async () => {
      const cmd = {
        workspace: data.workspace,
        project,
        request: crypto.randomUUID(),
        ...(undo
          ? {
              operation: 'bulk-undo',
              undo: undo.batch,
              reason: 'Undo change ' + undo.sequence + ' · ' + undo.reason.slice(0, 740),
            }
          : {
              operation: 'bulk-edit',
              codes: rows.map((r) => r.code),
              values,
              reason: reason.trim(),
              revision: data.revision,
            }),
      };
      const report = await post(data.workspace, 'roadmap/preview', cmd);
      if (report.request !== cmd.request || !report.digest || !report.changes?.length)
        throw Error('Preview did not match this request.');
      return { report, approved: { ...cmd, digest: report.digest } };
    });
  const apply = () =>
    run(async () => {
      const { receipt } = await post(data.workspace, 'roadmap/apply', state.approved);
      if (receipt?.request !== state.approved.request || receipt.count !== state.report.changes.length)
        throw Error('Receipt does not match the preview.');
      return { receipt };
    });
  useLayoutEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  const finish = () => (state.receipt ? refresh() : close());
  const title = state.receipt
    ? 'Change saved'
    : state.report
      ? undo
        ? 'Review undo'
        : 'Review changes'
      : undo
        ? 'Undo bulk edit'
        : 'Edit ' + rows.length + ' selected';
  return (
    <dialog
      className="bulk-dialog"
      aria-labelledby="bulk-heading"
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        if (!state.busy) finish();
      }}
    >
      <h2 id="bulk-heading">{title}</h2>
      {state.receipt ? (
        <p role="status">
          {state.receipt.count} items {undo ? 'restored' : 'updated'} in {project}. Change #{state.receipt.sequence} is
          recorded in History.
        </p>
      ) : state.report ? (
        <Preview report={state.report} />
      ) : undo ? (
        <p>
          Preview restoring the records from change #{undo.sequence} in {project}. If any record changed since, the
          entire undo stops.
        </p>
      ) : (
        <>
          <small>{project} · Unchanged fields keep their current values.</small>
          <fieldset disabled={state.busy}>
            <label>
              Priority
              <select value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="">Keep current</option>
                {priorities.map((p) => (
                  <option key={p}>{p}</option>
                ))}
                <option value="unset">Clear priority</option>
              </select>
            </label>
            <label>
              Work class
              <select value={workClass} onChange={(e) => setClass(e.target.value)}>
                <option value="">Keep current</option>
                {classes.map((c) => (
                  <option key={c} value={c}>
                    {label(c)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Planning
              <select value={action} onChange={(e) => setAction(e.target.value)}>
                <option value="">Keep in backlog</option>
                <option value="active">Add to active plan</option>
                <option value="park" disabled={rows.some((r) => r.status !== 'PLANNED')}>
                  Park unstarted work
                </option>
              </select>
            </label>
            {rows.every((r) => r.itemLevel === 'feature') && (parents.length > 0 || rows.some((r) => r.itemParent)) && (
              <label>
                Parent initiative
                <select value={parent} onChange={(e) => setParent(e.target.value)}>
                  <option value="">Keep current</option>
                  <option value="none">Remove parent</option>
                  {parents.map((r) => (
                    <option key={r.id} value={r.code}>
                      {r.code} · {r.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Reason for change
              <input
                maxLength={800}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Why change these items?"
              />
            </label>
          </fieldset>
          <details>
            <summary>Selected items ({rows.length})</summary>
            {rows.map((r) => (
              <p key={r.id}>
                {r.code} · {r.title}
              </p>
            ))}
          </details>
        </>
      )}
      {state.error && (
        <p role="alert" className="rr-warn">
          {state.error}
        </p>
      )}
      <footer className="rr-line">
        {state.receipt ? (
          <button onClick={refresh} className="rr-primary">
            Return to grooming
          </button>
        ) : (
          <>
            <button disabled={state.busy} onClick={close}>
              Cancel
            </button>
            {state.report && !undo && !state.error && (
              <button disabled={state.busy} onClick={clear}>
                Edit proposal
              </button>
            )}
            {state.report ? (
              <button className="rr-primary" disabled={state.busy} onClick={apply}>
                {state.busy
                  ? 'Saving…'
                  : state.error
                    ? 'Retry same request'
                    : undo
                      ? 'Approve undo'
                      : 'Approve changes'}
              </button>
            ) : (
              <button
                className="rr-primary"
                disabled={state.busy || (!undo && (!reason.trim() || !Object.keys(values).length))}
                onClick={preview}
              >
                {state.busy ? 'Checking…' : undo ? 'Preview undo' : 'Preview changes'}
              </button>
            )}
          </>
        )}
      </footer>
    </dialog>
  );
}

export function UndoBatch({ data, history, route, refresh }) {
  const [open, setOpen] = useState(false);
  const [chosen, choose] = useState('');
  const batches = new Map();
  for (const event of history?.events ?? []) {
    if (!event.batch) continue;
    const project = event.id.split(':')[0];
    if ((route.project && project !== route.project) || !data.writableProjects?.includes(project)) continue;
    if (event.operation === 'bulk-undo') batches.delete(event.undo);
    else batches.set(event.batch, { ...event, project });
  }
  const options = [...batches.values()].reverse();
  const last = batches.get(chosen) ?? options[0];
  if (!last) return null;
  return (
    <>
      {options.length > 1 && (
        <select
          className="bulk-history"
          aria-label="Bulk change to undo"
          value={last.batch}
          onChange={(e) => choose(e.target.value)}
        >
          {options.map((e) => (
            <option key={e.batch} value={e.batch}>
              #{e.sequence} · {e.project} · {e.reason}
            </option>
          ))}
        </select>
      )}
      <button onClick={() => setOpen(true)}>
        <Undo2 />
        Undo bulk edit #{last.sequence}
      </button>
      {open && <Editor {...{ data, refresh }} undo={last} close={() => setOpen(false)} />}
    </>
  );
}

export function BulkSelection({ entries, page, data, refresh, route, go, children }) {
  const [open, setOpen] = useState(false);
  const ids = pickedIds(route.picks);
  const rows = entries.map((e) => e.row).filter((r) => ids.has(r.id));
  const setRows = (next) => go({ picks: next.length ? JSON.stringify(next.map((r) => r.id)) : '' }, true);
  const writable = (r) => data.writableProjects?.includes(r.project) && !!r.code;
  const project = rows[0]?.project;
  const sameProject = rows.every((r) => r.project === project);
  const editable = rows.length > 0 && sameProject && rows.every(writable);
  const candidates = page.map((e) => e.row);
  const available = candidates.filter((r) => !ids.has(r.id));
  const checkbox = (row) => (
    <label className="bulk-box">
      <input
        type="checkbox"
        aria-label={'Select ' + row.id}
        checked={ids.has(row.id)}
        disabled={rows.length >= 100 && !ids.has(row.id)}
        onChange={() => setRows(ids.has(row.id) ? rows.filter((r) => r.id !== row.id) : [...rows, row])}
      />
    </label>
  );
  return (
    <>
      <div className="rr-line rr-between bulk-bar">
        <div className="rr-line">
          <button
            disabled={!candidates.length || rows.length + available.length > 100}
            onClick={() =>
              setRows(available.length ? [...rows, ...available] : rows.filter((r) => !candidates.includes(r)))
            }
          >
            {available.length ? 'Select page' : 'Clear page'}
          </button>
          {rows.length > 0 && (
            <>
              <small>
                {rows.length} of 100 selected · {sameProject ? project : 'Multiple projects'}
              </small>
              <button onClick={() => setRows([])}>Clear</button>
            </>
          )}
        </div>
        <div className="rr-line">
          {rows.length > 0 && !editable && <small>{sameProject ? 'Read only' : 'Edit one project at a time'}</small>}
          <button
            className="rr-primary"
            data-rm="plan-selection"
            disabled={!rows.length}
            onClick={() =>
              go({ ...parallelAddress('', '', route.project, 'picked'), picks: JSON.stringify(rows.map((r) => r.id)) })
            }
          >
            <GitBranch /> Plan selection
          </button>
          {entries.some(({ row }) => writable(row)) && (
            <button disabled={!editable} onClick={() => setOpen(true)}>
              <Pencil /> Bulk edit
            </button>
          )}
        </div>
      </div>
      {children(checkbox)}
      {open && editable && <Editor {...{ data, rows, refresh }} close={() => setOpen(false)} />}
    </>
  );
}
