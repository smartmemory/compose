/**
 * roadmapFind.js — the client side of GET /api/roadmap/map/find (COMP-USABILITY-S3-FIND-FROM-TOP).
 *
 * One find over the whole roadmap tree, used by the Map's find box and by Cmd-K alike (one source). A chosen match opens
 * through the Map's address (COMP-USABILITY-S2: `node=<level>:<id>`, `open=` per row on its path), the one door every other
 * way into the Map uses; the browser never holds the tree.
 */
import { useEffect, useState } from 'react';
import { pushReaderVisit } from '../components/roadmap/reader/useReader.js';
import { wsFetch } from './wsFetch.js';
import { buildUrl } from '../../lib/url-state.js';

// 1. Settings (defaults by job-17-opus, not owner-set)
export const FIND_MAX_QUERY = 200;
export const FIND_DEBOUNCE_MS = 200;
/** What a person calls each level: a task row on the Map is a unit (its record panel is the unit's). */
export const LEVEL_WORD = { block: 'block', feature: 'feature', task: 'unit' };

// 2. The read
/** One find: `{q, total, limit, more, matches}`; text over FIND_MAX_QUERY characters is cut before it is sent. */
export async function fetchRoadmapFind(text, { limit, cut } = {}) {
  const q = new URLSearchParams({ q: String(text ?? '').trim().slice(0, FIND_MAX_QUERY) });
  if (cut) q.set('cut', cut);
  if (limit) q.set('limit', String(limit));
  const res = await wsFetch(`/api/roadmap/map/find?${q}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || `roadmap find ${res.status}`), { noRoadmap: res.status === 404 });
  return body;
}

/**
 * The find for a typed text, debounced: `{status: 'idle'|'loading'|'ok'|'error', q, body, error}`. Empty text is idle and
 * sends nothing; an answer for an older text, or for another `project` than the chosen one, is dropped.
 */
export function useRoadmapFind(text, { limit, cut, enabled = true, project } = {}) {
  const q = enabled ? String(text ?? '').trim() : '';
  const [state, setState] = useState({ status: 'idle', q: '', body: null, error: null });
  useEffect(() => {
    if (!q) { setState({ status: 'idle', q: '', body: null, error: null }); return undefined; }
    let live = true;
    setState((s) => ({ ...s, status: 'loading', q }));
    const t = setTimeout(() => {
      fetchRoadmapFind(q, { limit, cut }).then(
        (body) => live && setState({ status: 'ok', q, body, error: null }),
        (e) => {
          if (!live) return;
          console.warn(`[roadmap-find] WARNING the roadmap find could not be read: ${e.message ?? e}`);
          setState({ status: 'error', q, body: null, error: String(e.message ?? e), noRoadmap: e.noRoadmap === true });
        });
    }, FIND_DEBOUNCE_MS);
    return () => { live = false; clearTimeout(t); };
  }, [q, limit, cut, project]);
  return state;
}

// 3. From a match to the Map's address
/** The match as a Map row. */
export const matchRow = (m) => ({ level: m.level, id: m.id });

/** The rows to open so the match shows: its path (block, then feature). */
export const matchOpenRows = (m) => (m.path ?? []).map((p) => ({ level: p.level, id: p.id }));

/** "1 Demo 2026-12-04 and video › EXAMPLE-FEATURE-1", the path as one line (empty for a block). */
export const pathLine = (m) => (m.path ?? []).map((p) => (p.level === 'block' ? `${p.id} ${p.title ?? ''}`.trim() : p.id)).join(' › ');

/**
 * Open a match on the Map from anywhere (Cmd-K): push the Map address naming it and its path, then a `popstate` so the shell
 * (App's listener: view) and a mounted Map (useMapPlace: node, open) read it, as Back would. The address is the only copy.
 */
export function openRoadmapMatch(m) {
  const loc = globalThis.location;
  if (!loc || !globalThis.history) return false;
  const url = buildUrl({ view: 'roadmap-map', pane: null, ribbonHash: '', node: matchRow(m), open: matchOpenRows(m), unit: null }, loc.search);
  pushReaderVisit(url, new URLSearchParams(loc.search).get('rm'));
  globalThis.dispatchEvent?.(new PopStateEvent('popstate', { state: globalThis.history.state }));
  return true;
}
