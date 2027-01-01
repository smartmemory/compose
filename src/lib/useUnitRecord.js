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
  if (!res.ok) throw Object.assign(new Error(body?.error ?? `HTTP ${res.status}`), { status:res.status });
  return body;
}

/** `{status: 'loading'|'ok'|'error', record, error, reload}` for `id` (null id = idle). */
export function useUnitRecord(id, lane = null) {
  const want = id ? `${id}\n${lane ?? ''}` : null; // one id in two lanes is two reads
  const [state, setState] = useState({ status: id ? 'loading' : 'idle', record: null, error: null, forId: want });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!id) { setState({ status: 'idle', record: null, error: null, forId: want }); return undefined; }
    const ctl = new AbortController();
    setState({ status: 'loading', record: null, error: null, forId: want });
    getJson(`/api/units/${enc(id)}/record${lane ? `?lane=${enc(lane)}` : ''}`, ctl.signal)
      .then((record) => {
        if (record?.id !== id) throw new Error('This response belongs to another unit');
        if (!ctl.signal.aborted) setState({ status:'ok', record, error:null, forId:want });
      })
      .catch((e) => { if (!ctl.signal.aborted) setState({ status: 'error', record: null, error: String(e?.message ?? e), forId: want }); });
    return () => ctl.abort();
  }, [id, lane, want, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  // COMP-USABILITY-S1-UNIT-RECORD-FROM-MAP: when `id` changes the state still holds the previous unit's read until the effect
  // runs; that render must say loading, never draw the other unit's record under the new id (one panel switches units).
  if (state.forId !== want) return { status: id ? 'loading' : 'idle', record: null, error: null, reload };
  const { forId: _forId, ...rest } = state;
  return { ...rest, reload };
}

/** `{status, file: {name, size, text, truncated}, error}` for one record file of `id`; null name = idle. */
export function useUnitFile(id, name, revision) {
  const url = id && name ? `/api/units/${enc(id)}/file?name=${enc(name)}` +
    (revision ? '&revision=' + enc(revision) : '') : null;
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!url) { setState(null); return; }
    const ctl = new AbortController();
    setState(null);
    getJson(url, ctl.signal).then(file => {
      if (ctl.signal.aborted) return;
      if (revision && (file?.revision !== revision || file.name !== name)) {
        throw Object.assign(new Error('File revision could not be confirmed'), {status:409});
      }
      setState({ url, status:'ok', file });
    }).catch(e => {
      if (ctl.signal.aborted) return;
      const reason = e.status === 409 ? 'Revision changed. Refresh the unit record.' : null;
      setState({ url, status:'error', code:e.status, error:reason || String(e.message ?? e) });
    });
    return () => ctl.abort();
  }, [url, name, revision]);
  return state?.url === url ? state : { status:url ? 'loading' : 'idle' };
}
