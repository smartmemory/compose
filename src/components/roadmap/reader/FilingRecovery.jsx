import React, { useEffect, useRef } from 'react';
import { post, useCommand } from './useRoadmapCommand.js';

// The project can reopen without a working proposal store. A lost reply is
// checked with a fresh read, never by resubmitting an application.
export function FilingRecovery({ recovery, workspace, done }) {
  const [state, run] = useCommand();
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const { project, checksum } = recovery;
  if (recovery.workspace !== workspace || !project || !/^[a-f0-9]{64}$/.test(checksum)) return null;
  const recover = () => run(async () => {
    const answer = await post(workspace, 'roadmap/recover-filing', { workspace, project, checksum });
    if (answer.workspace !== workspace || answer.project !== project || answer.checksum !== checksum ||
        !['kept', 'rolled-back'].includes(answer.outcome))
      throw Error('The recovery could not be confirmed.');
    if (mounted.current) done(answer);
    return {};
  });
  return <section className="rr-inset" aria-label="Recover interrupted filing">
    <p>Recover keeps the filing for <strong>{project}</strong> if all its changes were saved. Otherwise it undoes
      the partial filing. Earlier receipts stay in place. Conflicting edits stop recovery.</p>
    {state.error ? <p role="alert">{state.error} Choose Retry to check the roadmap again.</p>
      : <button type="button" className="rr-primary" disabled={state.busy} onClick={recover}>
        {state.busy ? 'Checking records…' : 'Recover filing for ' + project}
      </button>}
  </section>;
}
