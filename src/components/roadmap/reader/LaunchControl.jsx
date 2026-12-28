// Review one exact, host-bound launcher proposal. A lost reply is checked against
// the server's start ledger instead of resubmitting a new request.
import React from 'react';
import LaunchReview from '../../LaunchReview.jsx';
import { NotRunning, StopStart } from '../../StartedJobs.jsx';
import { whyWords } from '../../../lib/sourceWords.js';
import { useEscapeBack } from '../../../lib/useEscapeBack.js';
import {
  executionLinks,
  entryHold,
  deliveryHold,
  fileHold,
  laneBusy,
  outcomeWords,
  overWords,
  resourceHold,
  runningFeatures,
  occupiedKeys,
  liveReceipts,
  provenRows,
} from '../../../../lib/roadmap-dispatch.js';
import { LaunchRecovery, useLaunchRecovery } from '../../LaunchRecovery.jsx';
import { useExecution } from './useExecution.js';
import { besideWords, MORE_JOBS, startBound, startWords } from '../../../overview/initiativeAvailability.js';
import { post, useCommand } from './useRoadmapCommand.js';
import { done, stamp, label } from './model.js';

/** `over` = this start is proven not to run any more, or a new try followed it. `running` = its job was seen at work. `unsure` = no trace of it, and a person may say so. */
export function Receipt({ receipt, over, running, unsure, onStopped }) {
  return (
    <div role="status">
      <b>
        {receipt.unit} · {label(receipt.state)}
      </b>{' '}
      {receipt.job} · {stamp(receipt.at)}
      <small> · Request {receipt.request}</small>
      {receipt.reason && <p>{receipt.reason}</p>}
      {over && <p>{over}</p>}
      {running && <p>{running}</p>}
      {running && <StopStart request={receipt.request} unit={receipt.unit} onStopped={onStopped} />}
      {!over && !running && receipt.state === 'pending' && (
        <p className="rr-warn">Outcome unconfirmed. Check the existing job before any new launch.</p>
      )}
      {!over && !running && unsure && <NotRunning request={receipt.request} unit={receipt.unit} onSaid={onStopped} />}
      {!over && !running && receipt.state === 'accepted' && (
        <p>Launcher accepted the request. The exact execution attempt is still unverified.</p>
      )}
    </div>
  );
}

export function LaunchControl({ row, data, index, observations, handoffs, go }) {
  const recovery = useLaunchRecovery(data.workspace, row.id);
  const live = useExecution(data.workspace);
  const room = startBound(live.slots);
  const [state, run, clear] = useCommand();
  useEscapeBack(Boolean(state.words), () => { if (!state.busy) clear(); }); // as Cancel
  const { reading } = live;
  const links = executionLinks(data, handoffs, reading?.entries, reading?.disputes);
  const units = links.byFeature.get(row.id) ?? new Set();
  const disputed = links.conflicts.get(row.id) ?? [];
  const settled = new Set(reading?.settled);
  const attempts = provenRows(observations.rows, reading?.receipts ?? [], settled);
  const entries = (reading?.entries ?? []).filter((e) => units.has(e.id));
  const receipts = (reading?.receipts ?? []).filter((r) => r.feature === row.id);
  if (state.receipt && !receipts.some((r) => r.request === state.receipt.request)) receipts.unshift(state.receipt);
  const counting = liveReceipts(receipts);
  const over = (r) => r.state === 'refused' ? null
    : !counting.includes(r) ? 'A new try followed this start.'
    : settled.has(r.request) ? overWords(reading?.outcomes?.[r.request], entries, r.request) : null;
  const running = (r) => reading?.outcomes?.[r.request]?.state === 'running' && counting.includes(r) ? outcomeWords(reading.outcomes[r.request]) : null;
  const open = row.depends_on.filter((id) => !index.byId.has(id) || !done(index.byId.get(id)));
  const hold =
    row.ownershipHold ||
    (row.depends_on.some(id => index.byId.get(id)?.ownershipHold) && 'Verify prerequisites in their owning workspaces before launching') ||
    deliveryHold(row, links, attempts) ||
    resourceHold(row.id, occupiedKeys(data, links, attempts)) ||
    fileHold(data, row, runningFeatures(attempts, reading?.receipts ?? [], settled)) ||
    (open.length && 'Waiting for ' + open.join(', ')) ||
    (!data.writableProjects?.includes(row.project) && 'No project authorization') ||
    (live.free === 0 && 'All fleet slots are occupied') ||
    (handoffs.stale && 'Refresh work assignments') ||
    (!reading?.complete &&
      (live.loading ? 'Reading the local launch queue…' : whyWords(reading?.incomplete) || 'Launch queue incomplete or unavailable'));
  const preview = (e) =>
    run(async () => {
      const request = { workspace: data.workspace, revision: data.revision, feature: row.id, unit: e.id };
      const { summary, words } = await post(data.workspace, 'roadmap/execution/preview', request);
      if (
        !summary?.digest || !summary.request || summary.workspace !== data.workspace ||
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
      const item = recovery.remember(state.approved);
      try {
        const receipt = await post(data.workspace, 'roadmap/execution/start', state.approved);
        if (receipt?.request !== item.request || receipt.unit !== item.unit || receipt.feature !== item.feature ||
            !['accepted','refused'].includes(receipt.state)) throw Error('Check launch receipt');
        recovery.clear(item);
        return { receipt };
      } catch (error) {
        if (error.notSubmitted) recovery.clear(item);
        else recovery.check(item);
        return { error:error.message, nothing:error.notSubmitted };
      } finally {
        live.refresh();
        observations.refresh();
      }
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
            recovery.rows.forEach(recovery.check);
          }}
        >
          Check receipts
        </button>
        <button onClick={() => go({ mode: 'monitor', wave: '' })}>Monitor feature</button>
      </div>
      <small data-testid="launch-room">{startWords(room, MORE_JOBS)} {besideWords(room)}</small>
      <LaunchRecovery recovery={recovery} onDismiss={live.refresh} settled={reading?.settled} outcomes={reading?.outcomes} entries={reading?.entries} />
      {receipts.filter(r => !recovery.rows.some(item => item.request === r.request)).map((receipt) => (
        <Receipt key={receipt.request} receipt={receipt} over={over(receipt)} running={running(receipt)}
          unsure={counting.includes(receipt) && reading?.outcomes?.[receipt.request]?.canGiveUp}
          onStopped={() => { live.refresh(); observations.refresh(); }} />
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
      {row.status === 'PLANNED' && row.commitment !== 'active' && !row.ownershipHold && (data.writableProjects?.includes(row.project)
        ? <button onClick={() => go({ mode: 'plan' })}>Choose the active plan in Planning</button>
        : <p>The plan of this project cannot be changed from here. Start the feature in the terminal: /compose build {row.code}</p>)}
      {state.error && <p role="alert">{state.error}{!state.nothing && ' Check receipts before preparing another start.'}</p>}
      {state.words ? (
        <>
          <p>
            {state.words.command} · {state.words.unit} · {state.words.workKind} · {state.words.model} ·{' '}
            {state.words.effort} · {state.words.session}
          </p>
          <small>
            Target {state.words.cwd} · Report {state.words.report}
          </small>
          {state.words.retry && <p>This is try {state.words.retry.attempt}. The last start does not run any more. Its job and report stay.
            {state.words.retry.handedIn && ' It handed in a result: look at that first.'}</p>}
          <LaunchReview words={state.words} />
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
            const atWork = live.busy.find((j) => j.session === e.lane);
            const why =
              (recovery.held(e.id, e.retry) && 'Check the original request first') ||
              entryHold(e, row.id, links) ||
              (counting.some((r) => !settled.has(r.request) && (r.state === 'pending' || (r.unit === e.id && r.state === 'accepted'))) &&
                'Check existing launch') ||
              (atWork && laneBusy(e.lane, atWork.label));
            return (
              <div key={e.id} className="rr-line">
                <b>{e.id}</b> {e.lane} · {e.model}
                {why ? (
                  <small>{why}</small>
                ) : (
                  <button disabled={!!hold || state.busy} onClick={() => preview(e)}>
                    {e.retry ? 'Try again' : 'Preview launch'}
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
