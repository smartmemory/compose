import { useCallback, useEffect, useRef, useState } from 'react';
import { INITIAL_SOURCE, sourceFail, sourceOk } from '../lib/sourceState.js';
import { wsFetch } from '../lib/wsFetch.js';

// Keep the last successful observation for the lifetime of one workspace.
// Callers that switch workspaces must key the panel by both ID and root.
export function useEnvironmentHealth(enabled = true) {
  const [state, setState] = useState(INITIAL_SOURCE);
  const request = useRef(0);
  const mounted = useRef(false);
  const refresh = useCallback(async (force = false) => {
    if (!enabled || !mounted.current) return;
    const id = ++request.current;
    setState(previous => ({ ...previous, loading: true }));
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
  return { ...state, refresh };
}
