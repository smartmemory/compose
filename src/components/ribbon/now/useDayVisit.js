import { useEffect, useState } from 'react';
import { LAST_VISIT_KEY, readLastVisit } from '../../cockpit/what/whatRules.js';
import { refreshUnitIndex } from '../../../lib/useUnitIndex.js';

// The unit index is the shared ops feed. Hold one departure timestamp for
// both layouts and the open drawer until the next visit begins.
export function useDayVisit() {
  const [after, setAfter] = useState(readLastVisit);
  useEffect(() => {
    let visible = document.visibilityState !== 'hidden';
    let mounted = true;
    const leave = () => {
      if (!visible) return;
      visible = false;
      try { localStorage.setItem(LAST_VISIT_KEY, String(Date.now())); } catch { /* storage denied */ }
    };
    const enter = () => {
      if (visible) return;
      visible = true;
      setAfter(readLastVisit());
    };
    const change = () => document.visibilityState === 'hidden' ? leave() : enter();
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
  }, []);
  useEffect(() => {
    if (after !== null) refreshUnitIndex(after);
  }, [after]);
  return after;
}
