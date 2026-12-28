import { useCallback, useEffect, useState } from 'react';
import { startBuild } from '../../lib/startBuild.js';
import { ofAnotherProject } from '../../lib/clients/stratumProject.js';
import { useBuildReview, buildOutcome } from '../build/BuildReview.jsx';
import { notify } from './NotificationBar.jsx';

const GOING = new Set(['running', 'awaiting_gate']);

/**
 * "Start again" on a Stratum run (COMP-ROOM-BUILD, STRATUM-6). It only opens the confirmation every build has; nothing starts
 * before that is confirmed. Compose can start again what Compose started: the build whose record names this run. For any other
 * run the page says why the offer is missing.
 *
 * `run` is the run as the page read it, `builds(filter)` reads the build history (`GET /api/builds`), `chosen` is the open project.
 */
export default function StratumRunAgain({ run, builds, chosen }) {
  const [found, setFound] = useState(null); // { build, newest } | { error }
  const going = GOING.has(run.displayStatus);
  const foreign = ofAnotherProject(run.project, chosen);
  const look = useCallback(async () => {
    try {
      const build = (await builds({ flowId: run.id }))[0] ?? null;
      const newest = build?.featureCode ? (await builds({ featureCode: build.featureCode }))[0] ?? null : null;
      return { build, newest };
    } catch (error) {
      return { error: error.message };
    }
  }, [builds, run.id]);
  useEffect(() => {
    if (going || foreign) return undefined;
    let live = true;
    setFound(null);
    look().then((answer) => { if (live) setFound(answer); });
    return () => { live = false; };
  }, [look, going, foreign]);

  const { review, dialog } = useBuildReview(async (request) => {
    try {
      const result = await startBuild(request);
      const outcome = buildOutcome(result, request.featureCode, 'Build started again for ' + request.featureCode);
      notify(outcome.message, outcome.failed ? 'error' : 'info');
    } catch (error) {
      if (error.preview?.state === 'ready') return { preview: error.preview };
      notify(error.message || 'The build could not be started again', error.status === 409 ? 'warn' : 'error');
    }
    setFound(await look());
    return undefined;
  });

  const said = (text) => <span role="status" data-testid="run-again-why" className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{text}</span>;
  if (foreign) return said('This run belongs to another project. Open that project to start it again.');
  if (going) return said('This run has not ended yet. It can be started again once it has.');
  if (!found) return dialog || null;
  if (found.error) return <>{said(`Whether this run can be started again could not be checked: ${found.error}`)} <button type="button" className="sui-btn" onClick={() => { setFound(null); look().then(setFound); }}>Check again</button></>;
  const { build, newest } = found;
  if (!build) return said('Compose did not start this run, so it cannot be started again here. Start it again where it was started.');
  if (!build.featureCode?.trim() || !['feature', 'bug'].includes(build.mode)) return said('This kind of build cannot be started again from a run. Start it from the place it was started.');
  if (!build.workflow) return said('Compose has no record of the workflow this build ran, so it cannot be started again here. Open the work item and start a new build there.');

  // The same rule as in Past builds: a retry is for the newest attempt when it failed. Anything else runs that build once more.
  const retry = newest?.flowId === build.flowId && newest?.completedAt === build.completedAt && ['failed', 'aborted'].includes(build.status);
  const which = { completedAt: build.completedAt, flowId: build.flowId };
  const start = () => review({
    featureCode: build.featureCode, mode: build.mode, ...(retry ? { retryOf: which } : { again: which }),
  }, build);
  return <>{dialog}<button type="button" className="sui-btn" data-testid="run-again" onClick={start}>Start again</button></>;
}
