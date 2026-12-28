/**
 * useSourceReads.js — COMP-EFFORTS-UNFOLD-1: two small cached reads for the unfold: a cite's source line (N8) and a unit record
 * (layers 2 and 3, the existing GET /api/units/:id/record route, no new one). A failed read is a WARNING and a words result,
 * never an empty value.
 */
import { useEffect, useState } from 'react';
import { getWorkspaceId, wsFetch } from '../../../lib/wsFetch.js';

const TTL_MS = 20_000;
// IDs are local to the workspace. Retire the whole cache on switch so a late
// response can never populate the new workspace, even after a round trip.
let current;
export const resetSourceReads = () => { current = undefined; };

async function cached(kind, key, url, ttl) {
  const owner = getWorkspaceId();
  if (!current || current.owner !== owner) {
    current = { owner, cite: new Map(), record: new Map() };
  }
  const cache = current[kind];
  const hit = owner && cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  let value;
  try {
    const res = await wsFetch(url);
    if (!res.ok) {
      // the server's own words (a drifted cite says "unavailable: ..."), never just a status code
      let said = null;
      try { said = (await res.json())?.error ?? null; } catch { said = null; }
      throw new Error(said ? String(said).slice(0, 400) : 'HTTP ' + res.status);
    }
    value = { ok: true, data: await res.json() };
  } catch (e) {
    const why = String(e?.message ?? e);
    console.warn('[efforts] WARNING ' + kind + ' ' + key + ' could not be read (' + why + '): its source is not shown');
    value = { ok: false, why };
  }
  if (owner && owner === getWorkspaceId() && cache === current?.[kind]) {
    cache.set(key, { at: Date.now(), value });
  }
  return value;
}

// a source can drift while the page is open: a cite is read again after TTL_MS, like a record
export const readCite = (c) => cached('cite', c, '/api/efforts/cite?c=' + encodeURIComponent(c), TTL_MS);
export const readRecord = (id) => cached('record', id, '/api/units/' + encodeURIComponent(id) + '/record', TTL_MS);

/** `{loading, record, why}` for a unit id; a null id is "no unit", said in words by the caller. */
export function useUnitRecord(id, version = 0) {
  const [s, setS] = useState({ loading: id != null, record: null, why: null });
  useEffect(() => {
    if (id == null) { setS({ loading: false, record: null, why: null }); return undefined; }
    let dead = false;
    readRecord(id).then((r) => { if (!dead) setS({ loading: false, record: r.ok ? r.data : null, why: r.ok ? null : r.why }); });
    return () => { dead = true; };
  }, [id, version]);
  return s;
}
