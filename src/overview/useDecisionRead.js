// Browsing history never sends an answer. A different request invalidates every result and error still in flight.
import { useState, useEffect, useMemo } from 'react';
import { wsFetch } from '../lib/wsFetch.js';

export function useDecisionRead(workspace, review, search, busy) {
  const [result, set] = useState({});
  const [revision, retry] = useState(0);
  const url = useMemo(() => {
    const params = new URLSearchParams({ workspace });
    const history = review.mode === 'history';
    if (history && review.source === 'ledger') return null;
    const receipt = history && (review.approval || review.version);
    const values = receipt ? ['approval', 'version', 'record'] : review.record && history ? ['record'] :
      history ? ['project', 'repo', 'state', 'cursor', 'scope'] : ['project', 'repo', 'at'];
    for (const k of values) if (review[k]) params.set(k, review[k]);
    if (history && !receipt && !review.record && search) params.set('q', search);
    return '/api/decisions/context?' + params;
  }, [workspace, review, search]);
  useEffect(() => {
    if (!url || busy) return;
    const controller = new AbortController();
    const run = async () => {
      try {
        const res = await wsFetch(url, { signal: controller.signal, cache: 'no-store' });
        if (!res.headers.get('content-type')?.includes('application/json')) {
          throw new Error('Project decisions are unavailable here. Open this project on the local server.');
        }
        const body = await res.json();
        if (!res.ok || body.workspace !== workspace || !Array.isArray(body.rows)) {
          throw new Error(body.message || 'Reopen this project to read its decisions.');
        }
        if (!controller.signal.aborted) set(old => ({
          url, body, revision, good: Object.keys(body.sourceErrors || {}).length ? old.good : body.asOf,
        }));
      } catch (error) {
        if (!controller.signal.aborted) set(old => ({ url, error: error.message, revision, good: old.good }));
      }
    };
    const timer = setTimeout(run, url.includes('&q=') ? 160 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url, workspace, revision, busy]);
  const loading = result.url !== url || result.revision !== revision || busy;
  return { ...result, loading, retry: () => retry(n => n + 1) };
}
