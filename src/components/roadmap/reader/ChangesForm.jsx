import { PlanningFactors, FactorSummary, Effort } from './PlanningFactors.jsx';
import { factorForm, readForm } from './planningFactors.js';
import { openForPlanning } from '../../../../lib/roadmap-reader/commitment.js';
import { circleRefusal, waitingPath } from '../../../../lib/roadmap-reader/waiting-circle.js';
import React, { useState } from 'react';
import { post, useCommand } from './useRoadmapCommand.js';
import { catalog, dependencyPlan, label, match } from './model.js';

export function Scenario({ row, data, index, go, refresh }) {
  const [form, setForm] = useState(() => factorForm(row.planningFactors));
  const { value, error } = readForm(form);
  const factorsChanged =
    Boolean(error) || JSON.stringify(factorForm(value)) !== JSON.stringify(factorForm(row.planningFactors));
  const [selection, select] = useState(row.commitment ?? 'backlog');
  const [priority, change] = useState(row.priority ?? '');
  const [query, search] = useState('');
  const [target, choose] = useState('');
  const [reason, explain] = useState('');
  const [state, run, clear] = useCommand();
  const remove = row.depends_on.includes(target);
  const next = remove
    ? row.depends_on.filter((id) => id !== target)
    : target
      ? [...row.depends_on, target]
      : row.depends_on;
  const draft = { ...row, depends_on: next, planningFactors: value };
  const old = dependencyPlan(index, row.id);
  const proposed = dependencyPlan(catalog([...index.byId.values()].map((f) => (f.id === row.id ? draft : f))), row.id);
  const circle = target && !remove && waitingPath(target, row.id, (id) => index.byId.get(id)?.depends_on);
  const writable = !row.ownershipHold && data.writableProjects?.includes(row.project);
  const unlock = () => go({ tab: 'graph', target: row.id, item: row.id, scale: 'features' });
  const preview = (undo) =>
    run(async () => {
      const values = {};
      if (factorsChanged) values.planningFactors = value;
      if (selection !== (row.commitment ?? 'backlog')) values.commitment = selection;
      if (priority !== (row.priority ?? '')) values.priority = priority || null;
      if (target) {
        // A link to an item that is not there can still be removed: its id says which item it named (F-15).
        const cut = target.indexOf(':');
        const other = index.byId.get(target) ?? { project: cut > 0 ? target.slice(0, cut) : row.project, code: target.slice(cut + 1) };
        values.dependencyEdit = { action: remove ? 'remove' : 'add', project: other.project, code: other.code };
      }
      const cmd = {
        workspace: data.workspace,
        project: row.project,
        code: row.code,
        request: crypto.randomUUID(),
        ...(undo
          ? { operation: 'undo', undo, reason: 'Reverse ' + undo }
          : { operation: 'edit', reason, values, revision: data.revision }),
      };
      const report = await post(data.workspace, 'roadmap/preview', cmd);
      return { report, approved: { ...cmd, digest: report.digest } };
    });
  const apply = () =>
    run(async () => {
      const { receipt } = await post(data.workspace, 'roadmap/apply', state.approved);
      if (receipt.request !== state.approved.request) throw Error('Receipt does not match this request');
      return { receipt };
    });
  return (
    <section className="rr-panel rr-pad ra">
      <div className="rr-line rr-between">
        <h2>Plan a change</h2>
        <button onClick={unlock}>Trace current path</button>
      </div>
      {state.receipt ? (
        <div role="status">
          <strong>
            Recorded {state.receipt.operation} · Receipt {state.receipt.sequence}
          </strong>
          <small>This page still shows the earlier roadmap.</small>
          <button onClick={refresh}>Reload roadmap</button>
          {state.receipt.operation === 'edit' && (
            <button disabled={state.busy} onClick={() => preview(state.receipt.request)}>
              Preview undo
            </button>
          )}
        </div>
      ) : state.approved ? (
        <div>
          <strong>
            Review {state.approved.operation} · {state.approved.reason}
          </strong>
          <div className="rw-comparison">
            {['before', 'after'].map((k) => {
              const item = state.report[k];
              return (
                <section key={k}>
                  <h3>{label(k)}</h3>
                  <p>{item.commitment === 'active' ? 'Active plan' : 'Backlog'}</p>
                  <p>{item.priority ?? 'No priority'}</p>
                  {(state.report.before?.planningFactors || state.report.after?.planningFactors) && (
                    <FactorSummary value={item.planningFactors} />
                  )}
                  {item.links
                    .filter((l) => l.kind === 'depends_on')
                    .map((l) => (
                      <small key={JSON.stringify(l)}>
                        → {l.to_project ?? row.project}:{l.to_code} {l.strength === 'soft' && '· Optional'}
                      </small>
                    ))}
                </section>
              );
            })}
          </div>
          <small>Request {state.approved.request}</small>
          <button className="rr-primary" disabled={state.busy} onClick={apply}>
            {state.error ? 'Retry same request' : 'Confirm ' + state.approved.operation}
          </button>
          <button disabled={state.busy} onClick={clear}>
            Cancel preview
          </button>
        </div>
      ) : (
        <>
          <div className="rr-line">
            {openForPlanning(row) && (
              <label>
                Plan selection{' '}
                <select value={selection} onChange={(e) => select(e.target.value)}>
                  <option value="backlog">Backlog</option>
                  <option value="active">Active plan</option>
                </select>
              </label>
            )}
            <label>
              Priority{' '}
              <select value={priority} onChange={(e) => change(e.target.value)}>
                <option value="">Unset</option>
                {['P0', 'P1', 'P2', 'P3', 'HIGH', 'MEDIUM', 'LOW'].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <input
              type="search"
              placeholder="Find a prerequisite"
              aria-label="Find a prerequisite"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          {query && (
            <div className="net-results">
              {data.features
                .filter((f) => f.id !== row.id && match(f, query))
                .slice(0, 12)
                .map((f) => (
                  <button
                    key={f.id}
                    onClick={() => {
                      choose(f.id);
                      search('');
                    }}
                  >
                    {row.depends_on.includes(f.id) ? 'Remove' : 'Add'} {f.id} · {f.title}
                  </button>
                ))}
            </div>
          )}
          <div>
            {row.depends_on.map((id) => (
              <button key={id} onClick={() => choose(id)}>
                Remove {id}
              </button>
            ))}
          </div>
          <PlanningFactors
            form={form}
            update={setForm}
            error={error}
            proposed={proposed}
            current={old}
            changed={factorsChanged}
            reset={() => setForm(factorForm(row.planningFactors))}
          />
          <div className="rw-comparison">
            <section>
              <strong>Current · {old.steps ?? 'Unknown'} steps</strong>
              <Effort graph={old} />
              <small>
                {row.commitment === 'active' ? 'Active plan' : 'Backlog'} · {row.priority ?? 'No priority'} ·{' '}
                {row.depends_on.length} prerequisites
              </small>
            </section>
            <section>
              <strong>Proposed · {proposed.steps ?? 'Unknown'} steps</strong>
              <Effort graph={proposed} />
              <small>
                {selection === 'active' ? 'Active plan' : 'Backlog'} · {priority || 'No priority'} · {next.length}{' '}
                prerequisites
              </small>
              {target && (
                <button onClick={() => choose('')}>
                  {remove ? 'Remove' : 'Add'} {target} · Clear
                </button>
              )}
            </section>
          </div>
          {proposed.steps == null && (
            <p className="rr-warn">{circle ? circleRefusal([row.id, ...circle])
              : 'Check cycles, missing targets or disputed evidence before applying this scenario.'}</p>
          )}
          {writable ? (
            <div className="rr-line">
              <input
                aria-label="Reason for change"
                placeholder="Reason for change"
                value={reason}
                onChange={(e) => explain(e.target.value)}
              />
              <button
                className="rr-primary"
                disabled={
                  state.busy ||
                  !reason.trim() ||
                  !!error ||
                  (!target &&
                    !factorsChanged &&
                    selection === (row.commitment ?? 'backlog') &&
                    priority === (row.priority ?? '')) ||
                  // What was unclear before may stay so: another edit and the repair itself must get through (F-15).
                  (proposed.steps == null && old.steps != null && !remove) ||
                  (!!target && !remove && !index.byId.has(target))
                }
                onClick={() => preview()}
              >
                Preview change
              </button>
            </div>
          ) : (
            <small>
              Local scenario only.{' '}
              {row.ownershipHold || 'This workspace has no enabled roadmap writer for the project.'}
            </small>
          )}
          <div className="rr-line rr-between">
            <button
              onClick={() => {
                setForm(factorForm(row.planningFactors));
                select(row.commitment ?? 'backlog');
                change(row.priority ?? '');
                search('');
                choose('');
                explain('');
                clear();
              }}
            >
              Reset scenario
            </button>
            <button onClick={() => go({ mode: 'control' })}>Inspect control options</button>
          </div>
        </>
      )}
      {state.error && <p role="alert">{state.error}</p>}
    </section>
  );
}

export function Intake({ data, row, handoffs }) {
  const [work, id] = useState('');
  const [description, describe] = useState(row.title);
  const [deliverable, set] = useState('');
  const [criteria, check] = useState('');
  const [state, run, reset] = useCommand();
  const preview = () =>
    run(async () => {
      const request = {
        mode: 'intake',
        work,
        description,
        deliverable,
        project: handoffs.project,
        criteria: [criteria],
        features: [{ code: row.code ?? row.id }],
      };
      const { command, previewDigest, existing, issues, missing } = await post(
        data.workspace,
        'work-control/prepare',
        request,
      );
      if (existing) throw Error('Existing work · ' + existing.work);
      if (!command)
        throw Error([...(missing ?? []), ...(issues ?? []).map((i) => i.reason)].join(', ') || 'Incomplete filing');
      const { subject } = command.context;
      if (
        subject.workspace !== data.workspace ||
        subject.project !== handoffs.project ||
        subject.work !== work ||
        command.change.features[0].sha256 !== row.files['feature.json']
      )
        throw Error('Record changed. Reload the roadmap.');
      return { approved: { command, previewDigest } };
    });
  const file = () =>
    run(async () => {
      const { receipt } = await post(data.workspace, 'work-control/submit', state.approved);
      if (receipt.idempotencyKey !== state.approved.command.context.idempotencyKey) throw Error('Unconfirmed receipt');
      await handoffs.refresh();
      return { receipt };
    });
  return (
    <section>
      <h3>File work against {row.id}</h3>
      {state.receipt ? (
        <p role="status">
          Filed {work} · Receipt {state.receipt.event}
        </p>
      ) : state.approved ? (
        <div>
          <b>
            {work} · {description}
          </b>
          <p>{deliverable}</p>
          <p>Acceptance · {criteria}</p>
          <button className="rr-primary" disabled={state.busy} onClick={file}>
            {state.error ? 'Retry same filing' : 'Confirm filing'}
          </button>
          <button disabled={state.busy} onClick={reset}>
            Cancel preview
          </button>
        </div>
      ) : (
        <div className="ra">
          {/* what is confirmed next is what was sent */}
          <fieldset disabled={state.busy} style={{ display: 'contents' }}>
          <label>
            Work ID <input value={work} onChange={(e) => id(e.target.value)} />
          </label>
          <label>
            Description <input value={description} onChange={(e) => describe(e.target.value)} />
          </label>
          <label>
            Deliverable <input value={deliverable} onChange={(e) => set(e.target.value)} />
          </label>
          <label>
            Acceptance criterion <input value={criteria} onChange={(e) => check(e.target.value)} />
          </label>
          <button
            disabled={state.busy || ![work, description, deliverable, criteria].every((v) => v.trim())}
            onClick={preview}
          >
            Preview filing
          </button>
          </fieldset>
        </div>
      )}
      {state.error && <p role="alert">{state.error}</p>}
    </section>
  );
}

// Review assignment remains separate from filing and from any execution launcher.
export function ReviewRequest({ data, handoffs, work }) {
  const [participant, assign] = useState('');
  const [input, locate] = useState('');
  const [criteria, check] = useState('');
  const [state, run, reset] = useCommand();
  const preview = () =>
    run(async () => {
      const draft = { work, participant, input, description: 'Review ' + work, criteria: [criteria] };
      const { command, previewDigest } = await post(data.workspace, 'work-control/prepare', draft);
      const subject = command?.context.subject;
      if (
        !subject ||
        subject.workspace !== data.workspace ||
        subject.project !== handoffs.project ||
        subject.work !== work ||
        command.change.permission !== 'review' ||
        !command.context.baseVersion
      )
        throw Error('Review scope changed. Refresh before assigning.');
      return { approved: { command, previewDigest } };
    });
  const submit = () =>
    run(async () => {
      const { receipt } = await post(data.workspace, 'work-control/submit', state.approved);
      if (receipt.idempotencyKey !== state.approved.command.context.idempotencyKey)
        throw Error('Unconfirmed review. Check status.');
      await handoffs.refresh();
      return { receipt };
    });
  const change = state.approved?.command.change;
  return (
    <details>
      <summary>Request a review of {work}</summary>
      <small>
        {handoffs.monitored
          ? 'Automatic delivery enabled.'
          : 'Automatic delivery off. Offered reviews await the controller.'}
      </small>
      {state.receipt ? (
        <p role="status">Offered · {state.receipt.event}</p>
      ) : change ? (
        <div>
          <p>
            Read-only review · {change.participant} · Return to {change.returnTo}
          </p>
          <p>
            {change.input.locator} · {change.input.sha256.slice(0, 12)}
          </p>
          <p>
            {change.criteria.join(' · ')} · Accept by {new Date(change.acceptBy).toLocaleString()}
          </p>
          <button disabled={state.busy} onClick={submit}>
            {state.error ? 'Retry same offer' : 'Confirm review offer'}
          </button>
          <button disabled={state.busy} onClick={reset}>
            Cancel preview
          </button>
        </div>
      ) : (
        <div className="ra">
          <label>
            Registered reviewer <input value={participant} onChange={(e) => assign(e.target.value)} />
          </label>
          <label>
            Project-relative file <input value={input} onChange={(e) => locate(e.target.value)} />
          </label>
          <label>
            Review criterion <input value={criteria} onChange={(e) => check(e.target.value)} />
          </label>
          <button disabled={state.busy || ![participant, input, criteria].every((v) => v.trim())} onClick={preview}>
            Preview review
          </button>
        </div>
      )}
      {state.error && <p role="alert">{state.error}</p>}
    </details>
  );
}
