/**
 * useVisit.js: one page's visit to one project (COMP-V2-ACCEPTANCE-FIXES-1, A02-N1). Project home and Day both keep the
 * last visit through this hook. It holds the mark the page counts from, and on leaving (hidden, closed, another page,
 * another project) moves it to the time the answer shown last covers; when no count was shown the mark stays.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { readLastVisit, saveLastVisit } from './whatRules.js';

/**
 * `project`: the project's folder, null while it is not known. `again`: coming back to a hidden page starts a new visit
 * (Day); without it the page keeps its count until it is loaded again. Returns `{after, shown}`: the mark, and the
 * function the line calls with the time (epoch ms) covered by the count it draws.
 */
export function useVisit(project, { enabled = true, again = false } = {}) {
  const [visit, setVisit] = useState(() => ({ project, after: readLastVisit(project) }));
  // The project changed under the open page: its own mark counts from the first draw on.
  const current = visit.project === project ? visit : { project, after: readLastVisit(project) };
  if (current !== visit) setVisit(current);
  const covers = useRef(null);
  const shown = useCallback((coversTo, boundary) => { covers.current = { project, coversTo, boundary }; }, [project]);
  useEffect(() => {
    if (!enabled) return undefined;
    let visible = document.visibilityState !== 'hidden';
    let mounted = true;
    const leave = () => {
      if (!visible) return;
      visible = false;
      const last = covers.current;
      if (project && last?.project === project) saveLastVisit(project, last.coversTo, undefined, last.boundary);
    };
    const enter = () => {
      if (visible) return;
      visible = true;
      if (again) setVisit({ project, after: readLastVisit(project) });
    };
    const change = () => (document.visibilityState === 'hidden' ? leave() : enter());
    document.addEventListener('visibilitychange', change);
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', enter);
    // StrictMode replays setup and cleanup before the first microtask.
    let committed = false;
    queueMicrotask(() => { committed = mounted; });
    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', change);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', enter);
      if (committed) leave();
    };
  }, [enabled, again, project]);
  return { after: current.after, shown };
}
