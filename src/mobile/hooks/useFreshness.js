/**
 * useFreshness: is what the screen shows still fed by the server, and when was it last read?
 *
 * `offline` starts when the live channel closes, or when a read gets no answer at all (`unreached`: the channel can take much
 * longer to notice). After a close it ends only with a complete read made while the channel is open again, so
 * nothing can be started from an old picture in between. `asOf` is the moment of the last complete read, null for none.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export const OFFLINE_REFUSAL = 'The connection is lost. Try again when it is back.';
const RETRY_MS = 5000;
/** The longest wait between two tries to reach the server again: "connection lost" must not stay long after it is back. */
export const RECONNECT_WITHIN_MS = 5000;

export function useFreshness() {
  const [state, setState] = useState({ offline: false, asOf: null });
  const closedRef = useRef(false); // the live channel closed and has not opened again
  const offlineRef = useRef(false);

  const opened = useCallback(() => { closedRef.current = false; }, []);
  const unreached = useCallback(() => {
    offlineRef.current = true;
    setState((s) => (s.offline ? s : { ...s, offline: true }));
  }, []);
  const lost = useCallback(() => {
    closedRef.current = true;
    unreached();
  }, [unreached]);
  const wasRead = useCallback(() => {
    if (!closedRef.current) offlineRef.current = false;
    setState({ offline: offlineRef.current, asOf: Date.now() });
  }, []);

  return { ...state, closedRef, offlineRef, opened, unreached, lost, wasRead };
}

/** A read that failed although the server can be reached is repeated until one succeeds. A refusal (4xx) is not. */
export function useRetryRead({ failed, status, refetch, fresh: { closedRef } }) {
  const again = failed && !(status >= 400 && status < 500);
  useEffect(() => {
    if (!again) return undefined;
    const timer = setInterval(() => { if (!closedRef.current) refetch(); }, RETRY_MS);
    return () => clearInterval(timer);
  }, [again, refetch, closedRef]);
}
