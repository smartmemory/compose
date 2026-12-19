// Review one exact, host-bound launcher proposal. A lost reply is checked against
// the server's start ledger instead of resubmitting a new request.
import React from 'react';
import {
  executionLinks,
  entryHold,
  deliveryHold,
  resourceHold,
  occupiedKeys,
} from '../../../../lib/roadmap-dispatch.js';
import { useExecution } from './useExecution.js';
import { post, useCommand } from './useRoadmapCommand.js';
import { stamp, label } from './model.js';

function Receipt({ receipt, attempts }) {
  const related = attempts.filter(
    (a) =>
      a.unit === receipt.unit && a.feature === receipt.feature && Date.parse(a.at) >= Date.parse(receipt.at) - 1000,
  );
  return (
    <div role="status">
      <b>
        {receipt.unit} · {label(receipt.state)}
      </b>{' '}
      {receipt.job} · {stamp(receipt.at)}
      <small> · Request {receipt.request}</small>
      {receipt.reason && <p>{receipt.reason}</p>}
      {receipt.state === 'pending' && (
        <p className="rr-warn">Outcome unconfirmed. Check the existing job before any new launch.</p>
      )}
      {related.map((a) => (
        <p key={a.job + a.at}>
          {a.fresh ? '' : 'Last known · '}
          {a.job} · {a.state} · {a.responsible} · {stamp(a.at)}
        </p>
      ))}
    </div>
  );
}

export function LaunchControl({ row, data, index, observations, handoffs, go }) {
  const live = useExecution(data.workspace);
  const [state, run, clear] = useCommand();
  const { reading } = live;
  const links = executionLinks(data, handoffs, reading?.entries, reading?.disputes);
  const units = links.byFeature.get(row.id) ?? new Set();
  const disputed = links.conflicts.get(row.id) ?? [];
  const attempts = observations.rows;
  const entries = (reading?.entries ?? []).filter((e) => units.has(e.id));
  const receipts = (reading?.receipts ?? []).filter((r) => r.feature === row.id);
  if (state.receipt && !receipts.some((r) => r.request === state.receipt.request)) receipts.unshift(state.receipt);
  const open = row.depends_on.filter(
    (id) => !['COMPLETE', 'DONE', 'SHIPPED', 'LANDED'].includes(index.byId.get(id)?.status),
  );
  const hold =
    deliveryHold(row, links, attempts) ||
    resourceHold(row.id, occupiedKeys(data, links, attempts)) ||
    (open.length && 'Waiting for ' + open.join(', ')) ||
    (!data.writableProjects?.includes(row.project) && 'No project authorization') ||
    (live.free === 0 && 'All fleet slots are occupied') ||
    (handoffs.stale && 'Refresh work assignments') ||
    (!reading?.complete &&
      (live.loading ? 'Reading the local launch queue…' : 'Launch queue incomplete or unavailable'));
  const preview = (e) =>
    run(async () => {
      const request = { workspace: data.workspace, revision: data.revision, feature: row.id, unit: e.id };
      const { summary, words } = await post(data.workspace, 'roadmap/execution/preview', request);
      if (
        !summary?.digest ||
        !words ||
        summary.unit !== e.id ||
        summary.feature !== row.id ||
        summary.revision !== data.revision
      )
        throw Error('Launch scope changed');
      return {
        words,
        approved: { ...request, digest: summary.digest, request: summary.request, expires: summary.expires },
      };
    });
  const start = () =>
    run(async () => {
      const receipt = await post(data.workspace, 'roadmap/execution/start', state.approved);
      if (receipt?.request !== state.approved.request) throw Error('Check launch receipt');
      live.refresh();
      observations.refresh();
      return { receipt };
    });
  return (
    <section className="rr-panel rr-pad ra" aria-label="Start a filed unit">
      <div className="rr-line rr-between">
        <h3>Start a filed unit</h3>
        <button
          onClick={() => {
            live.refresh();
            observations.refresh();
            handoffs.refresh();
          }}
        >
          Check receipts
        </button>
        <button onClick={() => go({ mode: 'monitor', wave: '' })}>Monitor feature</button>
      </div>
      <small>{live.capacity} The launcher selects a seat and applies its gates.</small>
      {receipts.map((receipt) => (
        <Receipt key={receipt.request} {...{ receipt, attempts }} />
      ))}
      {disputed.map((d) => (
        <div key={d.id} className="rr-warn">
          <b>{d.id} held for duplicate queue rows</b>
          {d.occurrences.map((r, i) => (
            <p key={i}>
              {r.lane} · {r.state} · {r.source}
            </p>
          ))}
        </div>
      ))}
      {hold && <p className="rr-warn">{hold}</p>}
      {state.error && <p role="alert">{state.error} Check receipts before preparing another start.</p>}
      {state.words ? (
        <>
          <p>
            {state.words.command} · {state.words.unit} · {state.words.workKind} · {state.words.model} ·{' '}
            {state.words.effort} · {state.words.session}
          </p>
          <small>
            Target {state.words.cwd} · Report {state.words.report}
          </small>
          <small>
            Request {state.approved.request} · Expires {stamp(state.approved.expires)}. Approval may spend agent quota.
          </small>
          <div className="rr-line">
            <button disabled={state.busy} onClick={clear}>
              Cancel
            </button>
            <button
              className="rr-primary"
              disabled={state.busy || !!hold || !!state.error || Date.now() > state.approved.expires}
              onClick={start}
            >
              Approve and launch
            </button>
          </div>
        </>
      ) : (
        <>
          {!entries.length && !disputed.length && !live.loading && (
            <p>
              {units.size
                ? 'No eligible filed launch was found.'
                : 'No explicit unit link. File work or review its relationships first.'}
            </p>
          )}
          {entries.map((e) => {
            const why =
              entryHold(e, row.id, links) ||
              (receipts.some((r) => r.state === 'pending' || (r.unit === e.id && r.state === 'accepted')) &&
                'Check existing launch') ||
              (live.busy.some((j) => j.session === e.lane) && 'Lane occupied');
            return (
              <div key={e.id} className="rr-line">
                <b>{e.id}</b> {e.lane} · {e.model}
                {why ? (
                  <small>{why}</small>
                ) : (
                  <button disabled={!!hold || state.busy} onClick={() => preview(e)}>
                    Preview launch
                  </button>
                )}
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}
