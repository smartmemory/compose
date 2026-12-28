/**
 * useFeatureSessions: the stored sessions of one feature, from GET /api/session/history?featureCode=.
 * `sessions` is null until they are known. `error` is a sentence when they cannot be read, never an empty list.
 */
import { useEffect, useRef, useState } from 'react';
import { wsFetch } from '../../lib/wsFetch.js';

export const SESSIONS_READ = 50;

/** Read when the feature is shown, so a count beside a closed tab is right, again each time `opened` turns true and when `revision` changes. What was known stays meanwhile. */
export default function useFeatureSessions(featureCode, opened = false, revision = null) {
  const [state, setState] = useState({ code: null, sessions: null, error: null });

  const [turn, again] = useState(0);
  const was = useRef(opened);
  useEffect(() => {
    if (opened && !was.current) again((n) => n + 1);
    was.current = opened;
  }, [opened]);

  useEffect(() => {
    if (!featureCode) return undefined;
    const controller = new AbortController();
    const settle = (next) => { if (!controller.signal.aborted) setState({ code: featureCode, ...next }); };
    (async () => {
      try {
        const r = await wsFetch(`/api/session/history?featureCode=${encodeURIComponent(featureCode)}&limit=${SESSIONS_READ}`, { signal: controller.signal });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
        settle({ sessions: Array.isArray(data?.sessions) ? data.sessions : [], error: null });
      } catch (e) {
        if (controller.signal.aborted) return;
        console.warn('[useFeatureSessions] session history unreadable:', e?.message);
        settle({ sessions: null, error: e?.message || 'unreadable' });
      }
    })();
    return () => controller.abort();
  }, [featureCode, turn, revision]);

  return state.code === featureCode ? state : { sessions: null, error: null };
}
