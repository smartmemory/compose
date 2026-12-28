import { useEffect, useRef } from 'react';
import { isTerminalBuildStatus } from '../lib/pipeline-steps.js';

// The state of a build says "ended" a moment before its line is in the history (the health check runs in between).
const READ_AFTER_MS = [0, 2500, 10_000, 30_000];
const JUST_ENDED_MS = 60_000;

/** Reads the history of builds when a build has ended, and again until that build is in it. */
export function useHistoryAfterBuild(build, history, read) {
  const now = useRef({});
  now.current = { history, read };
  const open = useRef(null);
  const timers = useRef([]);
  const flowId = build?.flowId ?? null;
  const ended = !build || isTerminalBuildStatus(build.status);

  useEffect(() => {
    const before = open.current;
    open.current = ended ? null : { flowId };
    let gone = null;
    if (before && (ended || before.flowId !== flowId)) gone = before;
    // One that failed at once was never seen at work.
    else if (build && ended && Date.now() - Date.parse(build.completedAt) < JUST_ENDED_MS) gone = { flowId };
    if (!gone) return;
    timers.current.forEach(clearTimeout);
    timers.current = READ_AFTER_MS.map((ms) => setTimeout(() => {
      const listed = gone.flowId && now.current.history?.some((row) => row.flowId === gone.flowId);
      if (!listed) now.current.read?.();
    }, ms));
  }, [flowId, ended]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => timers.current.forEach(clearTimeout), []);
}
