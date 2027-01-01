import React, { useEffect, useRef, useState } from 'react';
import { validMark } from '../../lib/launch-mark.js';
import { checkOriginalExecutor, hasJobResult, linkPending } from '../lib/reviewedStart.js';

const FAILED = 'The original executor did not confirm this request. It stays unresolved. Do not start again.';
const STILL = 'The original executor has no verified answer yet. It stays unresolved. Do not start again.';

const needsLink = (workspace, receipt) => receipt.state === 'accepted' && receipt.executionVerified === true &&
  validMark(receipt.job, receipt.mark) && (receipt.planLinkPending ?? linkPending(workspace, receipt.request));

/** One press asks once. A missing link can only reconnect the original worker. */
export function OriginalExecutorCheck(props) {
  const {workspace, receipt} = props;
  return <Check key={JSON.stringify([workspace, receipt.request, receipt.state, receipt.mark])} {...props} />;
}

function Check({ workspace, receipt, onAnswer }) {
  const current = useRef(false);
  useEffect(() => { current.current = true; return () => { current.current = false; }; }, []);
  const [busy, setBusy] = useState(false);
  const [said, say] = useState('');
  const asking = useRef(false);
  const repair = needsLink(workspace, receipt);
  const finish = hasJobResult(receipt) && !receipt.jobResult.recorded;
  if (receipt.reviewedStart !== true || (receipt.state !== 'pending' && !repair && !finish)) return null;
  const ask = async () => {
    if (asking.current) return;
    asking.current = true;
    setBusy(true);
    say('');
    try {
      const found = await checkOriginalExecutor(workspace, receipt);
      if (!current.current) return;
      say(found.state === 'pending' ? STILL :
        repair && found.planLinkPending ? 'The plan link is still pending. Check the plan and any holds.' :
        finish && !found.jobResult?.recorded ? 'The result is still waiting. Check the original plan.' : '');
      onAnswer?.(found);
    } catch {
      if (current.current) say(finish ? 'Could not confirm the recorded result. Check the original receipt.' : repair ? 'Could not confirm the plan link. The original start is still recorded.' : FAILED);
    } finally {
      asking.current = false;
      if (current.current) setBusy(false);
    }
  };
  return <div className="space-y-1">
    <button type="button" disabled={busy} onClick={ask}
      className="border border-border rounded-md min-h-8 px-2 bg-background hover:bg-muted disabled:opacity-50">
      {busy ? 'Checking the original executor…' : repair ? 'Reconnect plan step' : finish ? 'Record job result' : 'Check original executor'}
    </button>
    {said && <p role="alert">{said}</p>}
  </div>;
}

/** What an accepted checked start proves, and what it does not. */
export function VerifiedWorker({ workspace, receipt }) {
  if (!receipt.job || !validMark(receipt.job, receipt.mark)) return <>The exact worker is unconfirmed.</>;
  if (receipt.jobResultUnavailable || receipt.jobResult && !hasJobResult(receipt))
    return <>Original worker verified. Its final result could not be confirmed. Check the original executor before continuing.</>;
  if (hasJobResult(receipt)) {
    const {outcome,at,recorded,retired} = receipt.jobResult;
    return <>Job {outcome} <time dateTime={at}>{new Date(at).toLocaleString('en-US')}</time>.{' '}
      {!recorded ? 'Waiting to record this result on the plan.' :
        outcome==='cancelled' && !retired ? 'Retire this assignment before requesting a new approval.' :
        'Result recorded on the plan. Delivery is reviewed separately.'}</>;
  }
  const unlinked = needsLink(workspace, receipt);
  return <>
    Original worker verified for this start. That does not show its current progress.
    {unlinked && <span className="block font-semibold">Plan link pending. The approved step could not be confirmed for this job.</span>}
  </>;
}
