// Filing is a project action. Saved proposals, previews and simulations
// never promote work, accept outputs or start jobs.
import React, { useEffect, useRef } from 'react';
import { ArrowRight, CheckCircle2, ChevronRight, Circle, FilePlus2, GitPullRequest, LockKeyhole, RotateCcw } from 'lucide-react';
import { post, useCommand } from './useRoadmapCommand.js';
import { filingStatus, workName } from './proposalApi.js';
import { PlanRevision } from './PlanRevision.jsx';
import { stamp } from './model.js';

const requests = 'file-proposal';
const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const amount = n => n + (n === 1 ? ' change' : ' changes');
const qualified = (project, code) => project + '/' + code;

function forRevision(row, command, target) {
  return row?.operation === requests && row.workspace === command.workspace && row.project === command.project &&
    row.revision === command.revision && row.proposal === command.values.proposal && workName(row.target) === workName(target);
}

function approved(answer, command, target, exact) {
  const row = answer?.receipt;
  return answer?.committed === true && forRevision(row, command, target) && (!exact || row.request === command.request) &&
    row.count > 0 && row.codes?.length === row.count && validHash(row.checksum) && Array.isArray(answer.pending);
}

export function ProposalFiling({ record, workspace, writable, go, reload, disabled, graph, continueRemaining, data, route }) {
  const { id, selected, current, aside, filing, remaining } = record;
  const { content: { target }, revision, source } = selected;
  const [state, run, clear] = useCommand();
  const mounted = useRef(false);
  const message = useRef(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (state.error || state.review) message.current?.focus(); }, [state.error, state.review]);
  const { projects = [], receipts = [], pending = [], interrupted } = filing ?? {};
  // A partially installed intent must not submit the still-missing changes.
  const recovery = !interrupted && filing?.recovery;
  const finished = projects.length > 0 && pending.length === 0 && receipts.length === projects.length;
  const done = new Map(receipts.map(row => [row.project, row]));
  const earlier = current !== revision || aside;
  const stale = graph && graph.revision !== source && !receipts.length;
  const hold = !filing ? 'Filing status unavailable. Reload before continuing.' : filing.hold ||
    (earlier && !finished && 'Only the latest open revision can be filed.') ||
    (stale && 'Review the updated roadmap before filing.');
  useEffect(() => {
    // Recheck a partial reading on return from another window. Do not discard
    // work in the editor or replay a submission while checking a receipt.
    if (!remaining || hold || disabled || state.busy || state.error || state.uncertain) return;
    let active = true, checking = false;
    async function checkPartial() {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const next = await filingStatus(workspace, id, revision);
        if (active && (next.filing.hold || !next.remaining || JSON.stringify(next.filing.receipts) !== JSON.stringify(receipts))) reload();
      } catch { if (active) reload(); }
      finally { checking = false; }
    }
    window.addEventListener('focus', checkPartial);
    document.addEventListener('visibilitychange', checkPartial);
    return () => {
      active = false;
      window.removeEventListener('focus', checkPartial);
      document.removeEventListener('visibilitychange', checkPartial);
    };
  }, [remaining, hold, disabled, state, workspace, id, revision, receipts, reload]);
  if (earlier && !receipts.length && !recovery && !interrupted) return null;
  const check = () => {
    if (mounted.current) reload();
    return {};
  };
  function review({ project, count }) {
    const command = { operation: requests, workspace, project, code: target.work,
      values: { proposal: id }, revision, request: crypto.randomUUID(),
      reason: 'File reviewed proposal for ' + qualified(target.project, target.work) + ' at revision ' + revision.slice(0, 12) };
    return run(async () => {
      const result = await post(workspace, 'roadmap/preview', command);
      if (approved(result, command, target, false)) return check();
      if (!forRevision(result, command, target) || command.request !== result.request || !validHash(result.digest) ||
          result.changes?.length !== count || !Array.isArray(result.outputs) ||
          result.changes.some(row => row.after?.status !== 'PLANNED' || row.after?.commitment !== 'backlog'))
        throw Error('This preview does not match the saved revision. Check the filing receipts.');
      return { review: result, command: { ...command, digest: result.digest } };
    });
  }
  function apply(command) {
    return run(async () => {
      if (command.workspace !== workspace || command.values.proposal !== id || command.revision !== revision ||
          command.code !== target.work || !validHash(command.digest)) throw Error('Check the original proposal before continuing.');
      try {
        const result = await post(workspace, 'roadmap/apply', command);
        if (!approved(result, command, target, true)) throw Error('The filing receipt could not be verified.');
        return check();
      } catch (error) {
        if (error.status >= 400 && error.status < 500) return { error: error.message };
        return { error: 'Filing unconfirmed. ' + error.message, uncertain: command };
      }
    });
  }
  const retry = state.uncertain ?? recovery;
  // A plan is compared only from a fully filed, latest proposal. Saved receipts stay readable for earlier ones.
  const planReview = finished && data && <PlanRevision {...{ data, target, route, go }} proposal={id} proposalRevision={revision}
    blocked={earlier ? 'Only the latest open revision can be compared.' : ''} />;
  return <><section className="rr-panel rr-pad rp-fields rp-filing" aria-label="File in backlog">
    <div className="rr-line rr-between">
      <h3>File in backlog</h3>
      {!!projects.length && <span className="rp-progress" role="status">
        <span aria-hidden="true">{projects.map(p => <i key={p.project} data-done={done.has(p.project)} />)}</span>
        {receipts.length} of {projects.length} {projects.length === 1 ? 'project' : 'projects'} filed
      </span>}
    </div>
    {hold && <p className="rr-warn">{hold}</p>}
    {!!projects.length && <ol className="rp-stages">{projects.map((owner, i) => {
      const { project, needs, count } = owner;
      const receipt = done.get(project);
      const waits = needs.filter(row => !done.has(row.project));
      const canWrite = writable?.includes(project);
      const recoverable = recovery?.project === project || interrupted === project;
      const Icon = receipt ? CheckCircle2 : recoverable ? RotateCcw : !canWrite || waits.length ? LockKeyhole : Circle;
      return <li key={project} data-done={!!receipt}>
        <Icon aria-hidden="true" />
        <div>
          <strong>{project} · {amount(count)}</strong>
          {receipt ? <Receipt {...{ receipt, go }} /> :
            <small>{recoverable ? 'Approved · Recovery needed' :
              waits.length ? 'Waiting for ' + waits.map(row => qualified(row.project, row.work)).join(', ') :
              remaining && hold ? 'On hold · Review the changed roadmap' :
              canWrite == null && hold ? 'Waiting for a complete roadmap' :
              !canWrite ? 'Write access required for ' + project : 'Awaiting review'}</small>}
        </div>
        {!receipt && !hold && !waits.length && canWrite && !state.review && !retry &&
          <button className="rr-primary" disabled={disabled || state.busy} data-rm={'owner-review-' + i}
            onClick={() => review(owner)}>Review changes for {project} <ChevronRight aria-hidden="true" /></button>}
      </li>;
    })}</ol>}
    {remaining && !earlier && !state.review && !retry &&
      <div className="rr-line"><button className={hold ? 'rr-primary' : ''} disabled={disabled || state.busy}
        onClick={continueRemaining}>Continue with remaining work</button>
        <small>Prepare an editable draft. You decide when to save it and what to file.</small>
      </div>}
    {state.busy && <p role="status">Checking {state.review || retry ? 'filing receipt' : 'project changes'}…</p>}
    {state.error && <p className="rr-warn" tabIndex={-1} ref={message} role="alert">{state.error}</p>}
    {state.review && !state.error && <Review preview={state.review} disabled={state.busy || disabled || !!hold}
      cancel={clear} confirm={() => apply(state.command)} focus={message} />}
    {(state.error || retry || hold) && <div className="rr-line">
      <button disabled={state.busy} onClick={check}>Check filing receipts</button>
      {retry && <button disabled={state.busy} onClick={() => apply(retry)}>
        {recovery ? 'Recover approved filing for ' + retry.project : 'Retry same filing'}
      </button>}
    </div>}
    {!!projects.length && <small>
      {filing.storage === 'git' ? 'Saved in Git. ' : receipts.length ? 'Local receipt recorded. ' : ''}
      {recovery ? 'Recovery uses the original approval. ' : finished ? 'Backlog updated. ' : 'Approve one project at a time. '}
      Active plans, output acceptance and running work stay unchanged.
    </small>}
  </section>{planReview}</>;
}

function Receipt({ receipt, go }) {
  const { sequence, ts, project, codes } = receipt;
  function history(code) {
    const feature = project + ':' + code;
    go({ tab: 'history', feature, event: 'change-' + sequence + '-' + feature,
      group: '', compare: '', since: '', until: '', old: '', recent: '', plan: '', member: '' });
  }
  return <>
    <small>Filed · {stamp(ts)} · Receipt {sequence}</small>
    <div className="rr-line">{codes.map(code => <button key={code} data-rm={'filing-' + project + '-' + code}
      aria-label={'History for ' + qualified(project, code)} onClick={() => history(code)}>{code} <ArrowRight aria-hidden="true" /></button>)}</div>
    <details><summary>Receipt details</summary>
      <small>Request {receipt.request}</small><small>Revision {receipt.revision}</small><small>Receipt {receipt.checksum}</small>
    </details>
  </>;
}

function Review({ preview, disabled, cancel, confirm, focus }) {
  const { changes, project, outputs, target } = preview;
  return <section className="rp-fields rr-inset" aria-label={'Changes in ' + project}>
    <div tabIndex={-1} ref={focus}>
      <h3>{amount(changes.length)} in {project}</h3>
      <small>Target {workName(target)} · Revision {preview.revision.slice(0, 10)}</small>
    </div>
    {changes.map(change => <Change key={change.code} {...{ change, project }} />)}
    {!!outputs.length && <div>
      <strong>Required outputs</strong>
      {outputs.map(({ name, producer, consumer, check }, i) => <div key={i}>
        <p>{name} · {workName(producer)} → {workName(consumer)}</p><small>{check}</small>
      </div>)}
    </div>}
    <div className="rr-line">
      <button className="rr-primary" disabled={disabled} onClick={confirm}>File {amount(changes.length)} in {project}</button>
      <button disabled={disabled} onClick={cancel}>Cancel filing</button>
    </div>
  </section>;
}

function Change({ change: { code, before, after, planningFactors }, project }) {
  const name = link => qualified(link.to_project ?? project, link.to_code);
  const prior = new Set(before?.links.filter(link => link.kind === 'depends_on').map(name));
  const links = after.links.filter(link => link.kind === 'depends_on');
  const Icon = before ? GitPullRequest : FilePlus2;
  return <div className="rp-change">
    <Icon aria-hidden="true" />
    <div>
      <strong>{before ? 'Update' : 'New'} · {code} · {after.title}</strong>
      <small>Backlog · {planningFactors?.remainingMinutes != null ? planningFactors.remainingMinutes + ' min remaining' : 'No estimate'}</small>
      {links.filter(link => !prior.has(name(link))).map(link =>
        <p key={name(link)}>+ {link.strength === 'soft' ? 'Advisory' : 'Requires'} {name(link)}</p>)}
      {!!prior.size && <small>Keep {Array.from(prior).join(', ')}</small>}
    </div>
  </div>;
}
