// Read the recorded roadmap changes for a room outside Planning. The same two reads as the History tab, no second store.
//
// One reading per opening: the server keeps a few snapshots only, and History itself must not lose its own to a poll here.
import { useCallback, useEffect, useRef, useState } from 'react';
import { wsFetch } from '../../../lib/wsFetch.js';
import { joinPages } from './historyModel.js';

const PAGES = 6; // ten versions each; past it the reader is told that older ones were not read
const FRESH_MS = 60_000;

async function readHistory(workspace, enough, signal) {
  const get = async (path) => {
    const res = await wsFetch('/api/roadmap/reader' + path, { headers: { 'X-Compose-Workspace-Id': workspace }, signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  };
  const { cut, project, features, skipped, portfolio, at } = await get('');
  const linksReadAt = Number.isFinite(Date.parse(at)) ? Date.parse(at) : Date.now();
  if (!cut || !Array.isArray(features)) throw new Error('unexpected roadmap answer');
  const own = '/history?cut=' + cut + '&project=' + encodeURIComponent(workspace); // a parent's members have rooms of their own
  const pages = [await get(own)];
  while (pages.at(-1).next && pages.length < PAGES && !enough(joinPages(pages)))
    pages.push(await get(own + '&before=' + pages.at(-1).next));
  return { project, features, skipped, portfolio, linksReadAt, history: joinPages(pages), more: !!pages.at(-1).next };
}

/**
 * -> {status: 'reading' | 'unread' | 'ready', project, features, skipped, history, more, error, refresh}. `more`: older versions exist
 * that were not read. `enough(history)` stops the way back, `scope` names what it looks for. A reading is kept while a new
 * one runs or fails, never past a change of workspace or scope.
 */
export function useHistory(workspace, { enabled = true, enough = () => true, scope = '' } = {}) {
  const key = workspace + ' ' + scope;
  const [state, set] = useState({ key: null });
  const [turn, setTurn] = useState(0);
  const last = useRef(null);
  const stop = useRef(enough);
  stop.current = enough;
  useEffect(() => {
    // A different workspace or scope can replace the stored reading even if
    // it fails. Returning to the first one then needs another request.
    if (last.current?.key !== key) last.current = null;
    if (!workspace || !enabled) return undefined;
    const { current: was } = last;
    if (was?.key === key && was.turn === turn && Date.now() - was.at < FRESH_MS) return undefined;
    const controller = new AbortController();
    const settle = (next) => { if (!controller.signal.aborted) set(next); };
    readHistory(workspace, (history) => stop.current(history), controller.signal).then(
      (read) => {
        if (!controller.signal.aborted) last.current = { key, turn, at: Date.now() };
        settle({ key, status: 'ready', ...read });
      },
      (e) => {
        if (controller.signal.aborted) return;
        console.warn('[roadmap changes] WARNING could not be read:', e.message);
        settle((old) => (old.key === key && old.history ? { ...old, error: e.message } : { key, status: 'unread', error: e.message }));
      },
    );
    return () => controller.abort();
  }, [workspace, enabled, key, turn]);
  const refresh = useCallback(() => setTurn((n) => n + 1), []);
  return { status: 'reading', ...(state.key === key && state), refresh };
}
