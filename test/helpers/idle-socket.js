/**
 * idle-socket.js: a WebSocket that never opens and never closes, for screen tests that place the records themselves.
 *
 * useVisionStore connects when it is created. With no server the connection closes some time later and the store forgets
 * whose records it holds (snapshotWorkspace: null). A decision opened just then is refused, rightly, and the test waits
 * for a call that never comes. Import this before anything that loads the store.
 */
class IdleSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = 0;
  send() {}
  close() {}
  addEventListener() {}
  removeEventListener() {}
}
globalThis.WebSocket = IdleSocket;
