import { useCallback, useEffect, useRef } from 'react';
import { useVisionStore } from '../vision/useVisionStore.js';
import { isTerminalBuildStatus } from '../../lib/pipeline-steps.js';

/**
 * The window a build is started from. The answer to a start comes only when the build has ended, so the window goes (`close`) as soon
 * as the build is shown; it must not stand before its Stop button that long. Only one build runs at a time, so the next one shown is ours.
 *
 * Returns `sending()`, called when a start is sent. What it returns says, when the answer comes, whether the window still waits for it:
 * a window that was closed since must not close the one opened after it.
 */
export function useStartWindow(close, open = true) {
  const active = useVisionStore((s) => s.activeBuild);
  const sent = useRef(null);
  useEffect(() => { sent.current = null; }, [open]);
  useEffect(() => () => { sent.current = null; }, []);
  useEffect(() => {
    if (!sent.current || !active || isTerminalBuildStatus(active.status) || active.startedAt === sent.current.before) return;
    sent.current = null;
    close?.();
  }, [active, close]);
  return useCallback(() => {
    const start = { before: active?.startedAt };
    sent.current = start;
    return () => sent.current === start;
  }, [active]);
}
