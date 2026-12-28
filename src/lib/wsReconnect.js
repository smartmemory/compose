/**
 * wsReconnect.js — reusable WebSocket reconnect helper.
 *
 * Extracted from useVisionStore.js (M2 prep for COMP-MOBILE). Replaces the
 * fixed 2s reconnect delay with exponential backoff capped at maxBackoffMs
 * (default 30s). Single connection identity, idempotent close().
 *
 * `url` accepts a string or a () => string function (resolved per connect
 * attempt — COMP-MOBILE-REMOTE S05 token-fresh reconnects).
 *
 * Behavior parity for desktop: first reconnect attempt is ~1s (2^0 * 1000),
 * mirroring the previous ~2s feel. Subsequent attempts back off: 2s, 4s, 8s,
 * 16s, then capped at maxBackoffMs. The attempt counter resets to 0 on a
 * successful onopen so a long-stable session starts fresh after a future drop.
 *
 * A late or doubled message never reaches `onMessage` (its second argument is the read message, so a reader need not parse
 * it again). `onGap(handle)` is called after a message before which others are missing: the reader asks for the present state.
 *
 * A channel belongs to the project of its page: it starts again when the page itself goes to another project, and it never
 * delivers the records of another one.
 */

import { announceChannelClosed } from './compose-api.js';
import { createLiveOrder } from './liveOrder.js';
import { getPageProject, lookAtProject, PAGE_PROJECT_CHANGED } from './pageProject.js';

export function createReconnectingWS({
  url,
  onMessage,
  onOpen,
  onClose,
  onError,
  onGap,
  maxBackoffMs = 30_000,
}) {
  let ws = null;
  let attempt = 0;
  let stopped = false;
  let reconnectTimer = null;
  let project = null; // the one this connection was opened for, null before the page knew its own

  // COMP-MOBILE-REMOTE S05: url may be a function — resolved fresh per
  // connect() attempt so reconnects pick up refreshed auth tokens.
  function resolveUrl(u) { return typeof u === 'function' ? u() : u; }

  function deliver(ev, order) {
    let msg = null;
    try { msg = JSON.parse(ev.data); } catch { /* the reader decides about text it cannot read */ }
    if (!msg || typeof msg !== 'object') { onMessage?.(ev); return; }
    if (msg.type === 'projectSwitched') lookAtProject();
    if (msg.type === 'hydrate' && msg.workspaceId && getPageProject() && msg.workspaceId !== getPageProject()) {
      // Opened before the page knew its project, while the computer went on to another one.
      console.warn('[live] records of another project not taken', msg.workspaceId);
      if (!project) restart();
      return;
    }
    const { old, gap } = order.judge(msg);
    if (old) console.warn('[live] older message dropped', msg.type, msg.stream, msg.revision);
    else onMessage?.(ev, msg);
    if (!gap) return;
    console.warn('[live] messages missing before', msg.type, msg.stream);
    onGap?.(handle);
  }

  function connect() {
    if (stopped) return;
    project = getPageProject();
    try {
      ws = new WebSocket(resolveUrl(url));
    } catch (err) {
      // URL/protocol level failure — schedule retry rather than throw
      onError?.(err);
      scheduleReconnect();
      return;
    }
    ws.onopen = () => {
      attempt = 0;
      onOpen?.(ws);
      lookAtProject();
    };
    const order = createLiveOrder();
    ws.onmessage = (ev) => deliver(ev, order);
    ws.onclose = () => {
      onClose?.();
      announceChannelClosed();
      scheduleReconnect();
    };
    ws.onerror = (err) => {
      onError?.(err);
      // Let onclose fire to drive reconnection.
    };
  }

  function scheduleReconnect() {
    if (stopped) return;
    if (reconnectTimer) return;
    const backoff = Math.min(maxBackoffMs, 1000 * Math.pow(2, attempt++));
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, backoff);
  }

  function drop() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (!ws) return;
    // Without its handlers first, so that closing does not schedule another try.
    try { ws.onopen = null; ws.onmessage = null; ws.onclose = null; ws.onerror = null; ws.close(); } catch { /* ignore */ }
    ws = null;
  }

  function restart() {
    if (stopped) return;
    drop();
    attempt = 0;
    onClose?.();
    connect();
  }

  const handle = {
    get socket() { return ws; },
    isOpen() { return ws?.readyState === 1; },
    send(data) {
      if (ws?.readyState === 1) ws.send(data);
    },
    close() {
      stopped = true;
      if (typeof window !== 'undefined') window.removeEventListener?.(PAGE_PROJECT_CHANGED, restart);
      drop();
    },
  };

  if (typeof window !== 'undefined') window.addEventListener?.(PAGE_PROJECT_CHANGED, restart);
  connect();
  return handle;
}
