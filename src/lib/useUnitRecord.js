/**
 * useUnitRecord.js — one unit's record (GET /api/units/<id>/record) and one record file (GET /api/units/<id>/file),
 * COMP-UNIT-RECORD-PANEL-1. The server does the join; the browser only fetches and shows it. A failed read is returned
 * as `{status: 'error', error}` with the server's reason, never as an empty record.
 */
import { useCallback, useEffect, useState } from 'react';

const enc = encodeURIComponent;

async function getJson(url, signal) {
  const res = await fetch(url, { signal });
  let body = null;
  try { body = await res.json(); } catch { /* a non-JSON body is reported by status below */ }
  if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
  return body;
}

/** `{status: 'loading'|'ok'|'error', record, error, reload}` for `id` (null id = idle). */
export function useUnitRecord(id) {
  const [state, setState] = useState({ status: id ? 'loading' : 'idle', record: null, error: null, forId: id });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!id) { setState({ status: 'idle', record: null, error: null, forId: id }); return undefined; }
    const ctl = new AbortController();
    setState({ status: 'loading', record: null, error: null, forId: id });
    getJson(`/api/units/${enc(id)}/record`, ctl.signal)
      .then((record) => setState({ status: 'ok', record, error: null, forId: id }))
      .catch((e) => { if (!ctl.signal.aborted) setState({ status: 'error', record: null, error: String(e?.message ?? e), forId: id }); });
    return () => ctl.abort();
  }, [id, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  // COMP-USABILITY-S1-UNIT-RECORD-FROM-MAP: when `id` changes the state still holds the previous unit's read until the effect
  // runs; that render must say loading, never draw the other unit's record under the new id (one panel switches units).
  if (state.forId !== id) return { status: id ? 'loading' : 'idle', record: null, error: null, reload };
  const { forId: _forId, ...rest } = state;
  return { ...rest, reload };
}

/** `{status, file: {name, size, text, truncated}, error}` for one record file of `id`; null name = idle. */
export function useUnitFile(id, name) {
  const [state, setState] = useState({ status: 'idle', file: null, error: null });
  useEffect(() => {
    if (!id || !name) { setState({ status: 'idle', file: null, error: null }); return undefined; }
    const ctl = new AbortController();
    setState({ status: 'loading', file: null, error: null });
    getJson(`/api/units/${enc(id)}/file?name=${enc(name)}`, ctl.signal)
      .then((file) => setState({ status: 'ok', file, error: null }))
      .catch((e) => { if (!ctl.signal.aborted) setState({ status: 'error', file: null, error: String(e?.message ?? e) }); });
    return () => ctl.abort();
  }, [id, name]);
  return state;
}
