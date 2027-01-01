// One comparison at a time, tied to the reading and the reason it was made with.
import { useEffect, useRef, useState } from 'react';
import { post } from './useRoadmapCommand.js';
import { matches, reviewCommand } from './planRevision.js';

const VOID = 'The plan changed. Compare again before approving.';

export function usePlanCompare(subject, cut) {
  const [reason, setReason] = useState('');
  const [state, set] = useState({});
  const latest = useRef('');
  const mark = JSON.stringify([cut, subject.proposal, subject.proposalRevision, reason]);
  latest.current = mark;
  const review = state.review?.mark === mark ? state.review : null;
  const stale = !!state.review && !review;
  async function compare() {
    if (state.busy || !reason.trim()) return;
    const command = reviewCommand(subject, reason);
    set({ busy: true });
    try {
      const preview = await post(subject.workspace, 'roadmap/preview', command);
      if (!matches(preview, command)) throw Error('This comparison does not match the selected plan.');
      set(latest.current === mark ? { review: { command, preview, mark } } : { error: VOID });
    } catch (error) { set({ error: error.message }); }
  }
  const drop = (error = null) => set(error ? { error } : {});
  useRecheck(subject.workspace, review, drop);
  return { reason, setReason, review, stale, busy: state.busy, error: state.error, compare, drop };
}

// Another window or the command line can change a plan. Check on return; never replace what is on screen unasked.
function useRecheck(workspace, review, drop) {
  useEffect(() => {
    if (!review) return;
    let active = true, checking = false;
    async function check() {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const preview = await post(workspace, 'roadmap/preview', review.command);
        if (active && preview.digest !== review.preview.digest) drop(VOID);
      } catch (error) { if (active) drop(VOID + ' ' + error.message); }
      finally { checking = false; }
    }
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [workspace, review]);
}
