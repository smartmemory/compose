// The displayed reading stays still while paused. Background polling can
// announce changed receipts. Only an explicit refresh adopts that reading.
import { useCallback, useEffect, useRef, useState } from 'react';
import { wsFetch } from '../../lib/wsFetch.js';
import { freshEvents, indexActivity } from '../activityModel.js';
import { recent } from './visit.js';

async function readWindow(workspace, { from, until }, signal) {
  const query = new URLSearchParams({ from: new Date(from).toISOString(), until: new Date(until).toISOString() });
  const events = [];
  let body;
  do {
    const res = await wsFetch('/api/builds/activity/replay?' + query, {
      signal, cache: 'no-store', headers: { 'X-Compose-Workspace-Id': workspace },
    });
    if ([401, 403, 409].includes(res.status)) throw Error(res.status === 409 ? 'expired' : 'denied');
    if (!res.ok) throw Error('unavailable');
    body = await res.json();
    if (body.workspace !== workspace || body.events?.some(e => e.work?.workspace !== workspace)) throw Error('denied');
    if (body.from !== query.get('from') || body.until !== query.get('until') ||
        (query.has('revision') && query.get('revision') !== body.revision)) throw Error('expired');
    if (!Array.isArray(body.events) || !body.revision || !body.readAt) throw Error('unavailable');
    events.push(...body.events);
    if (body.next) {
      if (Number(body.next) !== events.length || body.next === query.get('next')) throw Error('expired');
      query.set('revision', body.revision);
      query.set('next', body.next);
    }
  } while (body.next);
  return { ...body, index: indexActivity(events, from, until) };
}

export function useActivity(workspace, from, until, live, visible) {
  const [state, set] = useState({ busy: true });
  const current = useRef(null), request = useRef(null), streaming = useRef(live);
  streaming.current = live;
  const refresh = useCallback(async (adopt = true) => {
    if (request.current || !visible) return;
    const controller = new AbortController();
    request.current = controller;
    if (adopt) set(old => ({ ...old, busy: true }));
    const window = streaming.current ? recent(until - from) : current.current?.index || { from, until };
    try {
      const next = await readWindow(workspace, window, controller.signal);
      if (controller.signal.aborted) return;
      if (!adopt && !streaming.current && current.current) {
        const delta = freshEvents(current.current.index.events, next.index.events);
        const changed = current.current.revision !== next.revision;
        set(old => ({ ...old, delta, fault: null, busy: false, changed }));
        return;
      }
      current.current = next;
      set({ data: next, busy: false });
    } catch (error) {
      if (controller.signal.aborted) return;
      const reset = ['expired', 'denied'].includes(error.message) || error.name === 'ProjectLeft';
      if (reset) current.current = null;
      set({ data: current.current, busy: false, fault: reset ?
        'This activity reading expired or belongs to another project.' : 'Activity could not be refreshed.' });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [workspace, from, until, visible]);

  useEffect(() => {
    if (!visible) return;
    void refresh(!current.current);
    const timer = setInterval(() => void refresh(false), 30_000);
    return () => { clearInterval(timer); request.current?.abort(); request.current = null; };
  }, [refresh, visible]);
  return { ...state, refresh };
}

export function useVisible() {
  const [visible, set] = useState(() => !document.hidden);
  useEffect(() => {
    const changed = () => set(!document.hidden);
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);
  return visible;
}
