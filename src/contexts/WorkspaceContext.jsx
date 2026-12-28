/**
 * WorkspaceContext.jsx — React provider for the active workspace.
 *
 * COMP-WORKSPACE-HTTP T1:
 *   On mount, fetches GET /api/workspace, stores {id, root} in state, and
 *   calls setWorkspaceId(id) so subsequent wsFetch() calls carry the
 *   X-Compose-Workspace-Id header.
 *
 *   Exposes refresh() so callers can re-fetch after a project switch
 *   (POST /api/project/switch) — the cached id would otherwise go stale.
 *
 * Surfaced state:
 *   { loading, error, workspace, refresh }
 *
 *   - loading: true until the bootstrap request settles
 *   - error:   Error instance if the bootstrap request fails, else null
 *   - workspace: { id, root, source } from the server, else null
 *   - refresh: () => Promise<void>; re-fetches /api/workspace and updates cache
 *   - elsewhere: null, or { workspace, served } while the computer shows another project than this page. The page keeps its own
 *     project (reads, writes and live channels) until the person says otherwise; served false = it is no longer open there.
 *   - showOther: () => void; the person agrees: the page opens again, on the project the computer shows
 */
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { getWorkspaceId, setWorkspaceId, wsFetch } from '../lib/wsFetch.js';
import { CHANNEL_CLOSED } from '../lib/compose-api.js';
import { LOOK_AT_PROJECT } from '../lib/pageProject.js';
import { setRemoteMode } from '../lib/wsUrl.js';

const WorkspaceContext = createContext({
  loading: true,
  error: null,
  workspace: null,
  refresh: async () => {},
  elsewhere: null,
  showOther: () => {},
});

/** Several channels open or close together, and a switch made on this very page is over by then. */
const LOOK_AFTER_MS = 400;
const openAgain = () => window.location.reload();

export function WorkspaceProvider({ children, reload = openAgain }) {
  const [elsewhere, setElsewhere] = useState(null);
  const [state, setState] = useState({
    loading: true,
    error: null,
    workspace: null,
  });
  const request = useRef(0);

  const fetchWorkspace = useCallback(async () => {
    // A late boot read must not rebind requests after a project switch.
    const ticket = ++request.current;
    try {
      const r = await wsFetch('/api/workspace');
      if (!r.ok) throw new Error(`GET /api/workspace failed: ${r.status}`);
      const ws = await r.json();
      if (ticket !== request.current) return;
      setWorkspaceId(ws?.id ?? null);
      setState({ loading: false, error: null, workspace: ws });
      setElsewhere(null);
      // COMP-MOBILE-REMOTE: detect a remote-bound server so WS/SSE URL
      // builders switch to token-carrying form (desktop served via tunnel).
      // Best-effort — failures leave remote mode off (localhost default).
      try {
        const h = await fetch('/api/health');
        const hj = await h.json().catch(() => ({}));
        if (ticket === request.current && hj?.remote === true) setRemoteMode(true);
      } catch { /* gate off / older server — stay local */ }
    } catch (err) {
      if (ticket !== request.current) return;
      setState({ loading: false, error: err, workspace: null });
    }
  }, []);

  useEffect(() => {
    if (/^\/m\/pair\/?$/.test(window.location.pathname)) return;
    fetchWorkspace();
    return () => {
      request.current++;
    };
  }, [fetchWorkspace]);

  useEffect(() => {
    if (/^\/m\/pair\/?$/.test(window.location.pathname)) return undefined;
    let timer = null;
    let asked = 0;
    const look = async () => {
      timer = null;
      const own = getWorkspaceId();
      if (!own) { fetchWorkspace(); return; } // the first question got no answer: until one comes the page names no project
      const ticket = ++asked;
      try {
        const r = await wsFetch('/api/workspace');
        if (!r.ok) throw new Error(`GET /api/workspace failed: ${r.status}`);
        const shown = await r.json();
        if (ticket !== asked || own !== getWorkspaceId() || !shown?.id) return;
        setElsewhere(shown.id === own ? null : { workspace: shown, served: shown.served !== false });
      } catch (err) {
        console.warn('[workspace] could not look up which project the computer shows; the next connection asks again:', err?.message);
      }
    };
    const soon = () => { timer ??= setTimeout(look, LOOK_AFTER_MS); };
    const seen = () => { if (document.visibilityState !== 'hidden') soon(); };
    const signs = [[window, LOOK_AT_PROJECT, soon], [window, CHANNEL_CLOSED, soon], [window, 'online', soon], [document, 'visibilitychange', seen]];
    for (const [on, name, run] of signs) on.addEventListener(name, run);
    return () => {
      asked = -1;
      clearTimeout(timer);
      for (const [on, name, run] of signs) on.removeEventListener(name, run);
    };
  }, [fetchWorkspace]);

  return (
    <WorkspaceContext.Provider value={{ ...state, refresh: fetchWorkspace, elsewhere, showOther: reload }}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  return useContext(WorkspaceContext);
}
