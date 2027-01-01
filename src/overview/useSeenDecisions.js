import { useMemo, useRef } from 'react';

/**
 * The reading says once that a project has no decision on record. An approval that waited on this page since then is one,
 * answered or not, so the reading taken before its answer may not say "none recorded" beside the receipt of that answer.
 */
export function useSeenDecisions(data, approvals, workspaceId) {
  const seen = useRef(new Set());
  if (approvals?.rows?.length) seen.current.add(workspaceId);
  const outdated = Boolean(data?.asksAbsent) && seen.current.has(workspaceId);
  return useMemo(() => (outdated ? { ...data, asksAbsent: false } : data), [data, outdated]);
}
