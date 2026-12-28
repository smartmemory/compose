import { useCallback, useEffect, useRef, useState } from 'react';
import { INITIAL_SOURCE, sourceFail, sourceOk } from '../lib/sourceState.js';
import { wsFetch } from '../lib/wsFetch.js';

// It reads again by itself: soon after a failure, now and then after a good read, never while the page is hidden.
const AGAIN_MS = 60_000, AGAIN_AFTER_FAILURE_MS = 10_000;

// Keep the last successful observation for the lifetime of one workspace.
// Callers that switch workspaces must key the panel by both ID and root.
export function useEnvironmentHealth(enabled = true) {
  const [state, setState] = useState(INITIAL_SOURCE);
  const request = useRef(0);
  const mounted = useRef(false);
  const refresh = useCallback(async (force = false, quiet = false) => {
    if (!enabled || !mounted.current) return;
    const id = ++request.current;
    if (!quiet) setState(previous => ({ ...previous, loading: true }));
    try {
      const response = await wsFetch('/api/environment-health' + (force ? '?refresh=1' : ''));
      if (!response.ok) throw new Error('Health request failed (' + response.status + ')');
      const data = await response.json();
      if (!['ok', 'warn', 'error'].includes(data?.summary)) throw new Error('Invalid health report');
      if (id === request.current) setState(sourceOk(data));
    } catch (error) {
      if (id === request.current) setState(previous => sourceFail(previous, error));
    }
  }, [enabled]);
  useEffect(() => {
    mounted.current = true;
    refresh();
    const reconnect = () => refresh();
    window.addEventListener('online', reconnect);
    return () => {
      mounted.current = false;
      ++request.current;
      window.removeEventListener('online', reconnect);
    };
  }, [refresh]);
  useEffect(() => {
    if (!enabled || state.loading) return undefined;
    const timer = setInterval(() => { if (!document.hidden) refresh(false, true); }, state.error ? AGAIN_AFTER_FAILURE_MS : AGAIN_MS);
    return () => clearInterval(timer);
  }, [enabled, refresh, state]);
  return { ...state, refresh };
}
