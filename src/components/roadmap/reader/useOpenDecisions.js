// The decisions recorded as open, from the readings that exist. Reads only, once when the panel opens.
import { useMemo } from 'react';
import { useInitiativePaths } from '../../../overview/useInitiativePaths.js';
import { useWorkspaceRead } from './useReader.js';
import { openDecisions } from './decisionPaths.js';

export function useOpenDecisions({ workspace, index, project }) {
  const vision = useWorkspaceRead(workspace, '/api/vision/items');
  const questions = useWorkspaceRead(workspace, '/api/fleet/owner-gates');
  const initiative = useInitiativePaths(workspace);
  const found = useMemo(
    () => openDecisions(index, project, { vision: vision.data, questions: questions.data, initiative: initiative.data }),
    [index, project, vision.data, questions.data, initiative.data],
  );
  return {
    ...found,
    loading: (!vision.data && !vision.error) || (!questions.data && !questions.error) || (!initiative.data && !initiative.error),
    // An unreadable source is said, never read as "nothing is open".
    unread: [
      vision.error && 'approvals',
      (questions.error || questions.data?.unreadable) && 'questions to the owner',
      initiative.error && 'owner entries of initiatives',
    ].filter(Boolean),
  };
}
