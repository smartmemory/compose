/**
 * useEfforts.js — COMP-EFFORTS-UNFOLD-1: one client view of GET /api/efforts for the three first-screen tabs.
 *
 * Polls like the ribbon feed (hidden tab = no poll), keeps the PREVIOUS payload when a refresh fails (and says so, never an
 * empty list), and reports which lines changed text since the last payload so a line can rewrite with a fade (N4).
 * Line keys: `opening`, `effort:<id>`, `piece:<effort>/<piece>`, `ask:<id>`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { wsFetch } from '../../lib/wsFetch.js';

export const EFFORTS_URL = '/api/efforts';
export const EFFORTS_POLL_MS = 30_000;

/** The text of every line a reader can see, by key. */
export function lineTexts(p) {
  const m = new Map();
  if (!p || typeof p !== 'object') return m;
  if (p.opening) m.set('opening', p.opening.text ?? '');
  for (const a of p.waiting ?? []) m.set('ask:' + a.id, a.line?.text ?? a.title ?? '');
  for (const e of p.efforts ?? []) {
    m.set('effort:' + e.id, e.line?.text ?? '');
    for (const pc of e.pieces ?? []) m.set('piece:' + e.id + '/' + pc.id, pc.line?.text ?? '');
  }
  return m;
}

/** Keys whose text differs from the previous payload. A key new to the payload counts only when there was a previous one. */
export function changedKeys(prev, next) {
  const out = new Set();
  if (!prev) return out;
  const a = lineTexts(prev);
  for (const [k, t] of lineTexts(next)) if (a.get(k) !== t) out.add(k);
  return out;
}

export function useEfforts({ since = null, pollMs = EFFORTS_POLL_MS, enabled = true } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: true, changed: new Set(), version: 0 });
  const prev = useRef(null);
  const live = useRef(true);

  // An old in-flight poll must never put an answered request back.
  const latest = useRef(0);
  const load = useCallback(async () => {
    const sequence = ++latest.current;
    const url = EFFORTS_URL + (since ? '?since=' + encodeURIComponent(since) : '');
    try {
      const res = await wsFetch(url);
      if (!res.ok) {
        const said = res.status === 409 ? await res.json().catch(() => null) : null;
        throw new Error(said?.code === 'WorkspaceIdCollision' && said.error ? said.error : 'HTTP ' + res.status);
      }
      const data = await res.json();
      if (!live.current || sequence !== latest.current) return;
      const changed = changedKeys(prev.current, data);
      prev.current = data;
      setState((s) => ({ data, error: null, loading: false, changed, version: s.version + 1 }));
    } catch (e) {
      const why = String(e?.message ?? e);
      console.warn('[efforts] WARNING the efforts feed could not be read (' + why + '): ' + (prev.current ? 'showing the last payload' : 'nothing to show yet'));
      if (live.current && sequence === latest.current) setState((s) => ({ ...s, error: why, loading: false, changed: new Set() }));
    }
  }, [since]);

  useEffect(() => {
    live.current = true;
    if (!enabled) return undefined;
    load();
    const t = setInterval(() => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') load(); }, pollMs);
    return () => { live.current = false; clearInterval(t); };
  }, [enabled, pollMs, load]);

  return { ...state, refresh: load };
}
