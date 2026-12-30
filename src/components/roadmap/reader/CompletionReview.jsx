import React, { useState } from 'react';
import { statusWord } from './model.js';
import { post, useCommand } from './useRoadmapCommand.js';

export default function CompletionReview({ row, data, refresh }) {
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState('');
  const [state, run, clear] = useCommand();
  const level = row.itemLevel ?? row.level;
  if (!data.enrollment || row.project !== data.enrollment.project || !['feature', 'task'].includes(level) ||
      row.ownershipHold || row.invalidRecord || row.ambiguous || !data.writableProjects?.includes(row.project) ||
      !['PLANNED', 'IN_PROGRESS', 'PARTIAL'].includes(row.status)) return null;
  const policy = data.completionReview;
  const preview = () => run(async () => {
    const evidence = lines.trim().split(/\n+/).map(line => {
      const parts = line.trim().split(/\s+/);
      if (parts.length !== 2) throw Error('Use one repository ID and full commit SHA per line.');
      return {repository:parts[0], commit:parts[1]};
    });
    const command = { operation:'complete', workspace:data.workspace, project:row.project, code:row.code,
      request:crypto.randomUUID(), reason:reason.trim(), revision:data.revision, values:{evidence} };
    const report = await post(data.workspace, 'roadmap/preview', command);
    if (report.request !== command.request || report.code !== row.code || report.project !== row.project ||
        report.workspace !== data.workspace || report.after?.status !== 'COMPLETE' || !report.source?.commits?.length ||
        !report.digest) throw Error('Could not confirm the completion preview.');
    return {report, approved:{...command,digest:report.digest}};
  });
  const approve = () => run(async () => {
    const {receipt} = await post(data.workspace, 'roadmap/apply', state.approved);
    if (receipt?.operation !== 'complete' || receipt.request !== state.approved.request ||
        receipt.code !== row.code || receipt.project !== row.project || receipt.workspace !== data.workspace)
      throw Error('Receipt unconfirmed. Check History before submitting again.');
    return {receipt};
  });
  return <details className="rr-panel rr-pad ra">
    <summary>Record completed work</summary>
    {!policy?.repositories?.length ? <p>Completion review requires a host-approved evidence repository.</p> :
      policy.missing ? <p role="status">{policy.missing}</p> :
      state.receipt ? <div role="status">
        <p>{row.code} completed · Receipt {state.receipt.sequence} · {state.receipt.request}</p>
        <button onClick={refresh}>Refresh record</button>
      </div> : state.report ? <>
        <p><strong>{row.code}</strong> · {statusWord(state.report.before.status)} → {statusWord(state.report.after.status)}</p>
        <p>{state.report.reason}</p>
        <ul>{state.report.source.commits.map(c => <li className="break-all" key={c.repository+c.commit}>
          <strong>{c.repository}</strong> · {new Date(c.committedAt).toLocaleString('en-US')}<br/>
          <code>{c.commit}</code><br/>Verified against fetched origin/main <code>{c.tip}</code>
        </li>)}</ul>
        <p>Confirm the full {level} was delivered. Commit ancestry alone cannot establish test results or deployment.</p>
        <small>Request {state.approved.request}</small>
        <div className="rr-line">
          <button onClick={clear} disabled={state.busy}>Back to evidence</button>
          {policy.approve ? <button className="rr-primary" onClick={approve} disabled={state.busy}>
            Approve completion of {row.code}</button> : <small>This host can preview only.</small>}
        </div>
      </> : <>
        <p>Use a separate line for each repository ID and full commit SHA. Put the primary commit first.
          Available repositories include {policy.repositories.join(', ')}.</p>
        <label>Landed commits<textarea className="block w-full" rows={3} disabled={state.busy} value={lines}
          onChange={e => setLines(e.target.value)}/></label>
        <label>What was delivered?<textarea className="block w-full" rows={2} maxLength={800} disabled={state.busy}
          value={reason} onChange={e => setReason(e.target.value)}/></label>
        <button disabled={state.busy || !lines.trim() || !reason.trim()} onClick={preview}>Review completion</button>
      </>}
    {state.error && <p role="alert">{state.error}</p>}
  </details>;
}
