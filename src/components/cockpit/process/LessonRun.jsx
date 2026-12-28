import React, { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '../../ui/dialog.jsx';
import { useNavigation } from '../../../lib/navigation.jsx';
import { createStratumDataClient } from '../../../lib/clients/stratum.js';
import { NOT_RECORDED, projectName } from '../../../lib/clients/stratumProject.js';

const client = createStratumDataClient();

function Failure({ reason }) {
  let issues;
  try { issues = JSON.parse(reason); } catch { /* ordinary text */ }
  if (!Array.isArray(issues) || !issues.length || !issues.every(i => typeof i?.message === 'string'))
    return <p>{reason}</p>;
  return <>
    {issues.map((issue, i) => <p key={i}>{Array.isArray(issue.path) && issue.path.length > 0 &&
      <strong>{issue.path.join('.')} · </strong>}{issue.message}</p>)}
    <details><summary className="cursor-pointer">Full failure record</summary>
      <pre className="whitespace-pre-wrap">{reason}</pre>
    </details>
  </>;
}

// Fetch on opening only. Never fall back to the current step of a different
// run, or treat a run's current state as the outcome of a historical offer.
function Reading({ runId, stepId }) {
  const nav = useNavigation();
  const [run, setRun] = useState(undefined);
  useEffect(() => {
    let active = true;
    client.getRun(runId).then(value => {
      if (active) setRun(value);
    }, () => { if (active) setRun(null); });
    return () => { active = false; };
  }, [runId]);
  if (run === undefined) return <p role="status">Reading Stratum…</p>;
  if (!run || run.id !== runId || !Array.isArray(run.steps))
    return <p role="alert">This run is unavailable in Stratum. Close and reopen to retry.</p>;
  if (stepId && !run.steps.some(step => step.id === stepId))
    return <p role="alert">This step is missing from the recorded run.</p>;
  const state = stepId && Object.hasOwn(run.stepStates ?? {}, stepId) ? run.stepStates[stepId] : null;
  const attempts = state?.attempts ?? [];
  return <>
    <p>{run.flowName} · Run {run.displayStatus} · {projectName(run.project) ?? NOT_RECORDED}</p>
    {stepId && <>
      <p className="font-semibold">Step status · {state?.status ?? 'Unknown'}</p>
      {attempts.length ? <ol aria-label="Recorded attempts" className="space-y-2">
        {attempts.map((attempt, i) => <li className="rounded border border-border p-2" key={i}>
          <strong>Attempt {attempt.attempt}</strong>
          {Number.isFinite(Date.parse(attempt.at)) && <time className="block" dateTime={attempt.at}>{new Date(attempt.at).toLocaleString('en-US')}</time>}
          {attempt.failure?.reason && <Failure reason={attempt.failure.reason}/>}
        </li>)}
      </ol> : <p>No recorded attempts for this step.</p>}
      {state?.failure?.reason && !attempts.some(a => a.failure?.reason === state.failure.reason) &&
        <Failure reason={state.failure.reason}/>}
    </>}
    {nav?.openRoom && <button type="button" className="rounded border border-border px-3 py-2 hover:bg-accent"
      onClick={() => nav.openRoom('stratum', { kind:'run', id:runId, stepId })}>Open full run in Stratum</button>}
  </>;
}

export default function LessonRun({ runId, stepId }) {
  const nav = useNavigation();
  if (nav?.canNavigate?.('step', runId) === false) return <span>Stratum unavailable</span>;
  return <Dialog>
    <DialogTrigger className="py-1 text-primary underline underline-offset-2"
      aria-label={'Inspect Stratum run ' + runId + (stepId ? ' at ' + stepId : '')}>Inspect run</DialogTrigger>
    <DialogContent className="max-h-[85dvh] w-[min(32rem,94vw)] overflow-y-auto space-y-3 p-5 text-sm [overflow-wrap:anywhere]">
      <DialogTitle className="pr-6">Stratum · {stepId ?? 'Run'}</DialogTitle>
      <DialogDescription>Latest reading for <code>{runId}</code></DialogDescription>
      <Reading key={JSON.stringify([runId,stepId])} runId={runId} stepId={stepId} />
    </DialogContent>
  </Dialog>;
}
