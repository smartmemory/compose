// Read one saved revision. A changed reading or a new approval reads it again.
import { useEffect, useState } from 'react';
import { post } from './useRoadmapCommand.js';
import { historyCommand, recorded, matches } from './planRevision.js';

const ABSENT = 'That reviewed revision is unavailable';

export function usePlanHistory(subject, version, fresh) {
  const command = historyCommand(subject, version ? Number(version) : undefined);
  const key = JSON.stringify([command, fresh]);
  const [state, set] = useState({});
  useEffect(() => {
    let live = true;
    if (version && !/^[1-9][0-9]*$/.test(version)) {
      set({ key, error: 'Invalid plan version.' });
      return;
    }
    post(subject.workspace, 'roadmap/preview', command)
      .then(result => {
        if (!live) return;
        const { revision, preview } = result;
        const scope = revision?.scope;
        const values = { ...command.values, proposal: scope?.proposal, proposalRevision: scope?.proposalRevision };
        if (!recorded(revision, command) || !matches(preview, { ...command, values }) ||
            preview.digest !== revision.previewDigest || preview.scope.planId !== scope.planId ||
            preview.scope.baseVersion !== scope.baseVersion || !Array.isArray(result.revisions))
          throw Error('History did not match the requested plan version.');
        set({ key, result });
      })
      .catch(error => live && set({ key, ...(error.message === ABSENT ? { none: true } : { error: 'Could not read history. ' + error.message }) }));
    return () => { live = false; };
  }, [key]);
  return state.key === key ? state : { busy: true };
}
