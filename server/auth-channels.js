/**
 * auth-channels.js: the connections a paired phone has open right now.
 *
 * A token is checked when a connection opens. A socket or a stream lives on after that, so ending a phone's
 * access has to close what it already holds. Only connections that came in with a phone's own token are kept
 * here: the desktop and the integration token are never closed by this list.
 */

export function createAuthChannels() {
  /** device id -> set of functions that close one connection */
  const open = new Map();

  /**
   * Remember one open connection.
   * @param {string} deviceId
   * @param {() => void} close ends the connection at once
   * @returns {() => void} forget it (call when the connection ended by itself)
   */
  function track(deviceId, close) {
    if (!open.has(deviceId)) open.set(deviceId, new Set());
    const mine = open.get(deviceId);
    mine.add(close);
    return () => {
      mine.delete(close);
      if (!mine.size && open.get(deviceId) === mine) open.delete(deviceId);
    };
  }

  /** Close every connection of one phone. */
  function closeDevice(deviceId) {
    const mine = open.get(deviceId);
    if (!mine) return;
    open.delete(deviceId);
    for (const close of mine) {
      try { close(); } catch (error) {
        console.warn('[compose] WARNING a connection of a phone could not be closed: ' + error.message);
      }
    }
  }

  /** Close every connection of every phone. */
  function closeAll() {
    for (const deviceId of [...open.keys()]) closeDevice(deviceId);
  }

  return { track, closeDevice, closeAll };
}

/** Keep the answer to one request on the list until it is finished. */
export function trackResponse(store, deviceId, res) {
  if (typeof store.trackChannel !== 'function' || typeof res.once !== 'function') return;
  res.once('close', store.trackChannel(deviceId, () => res.destroy()));
}

/** Keep one upgraded socket on the list until it is closed. */
export function trackSocket(store, deviceId, socket) {
  if (!deviceId) return;
  socket.once('close', store.trackChannel(deviceId, () => socket.destroy()));
}
