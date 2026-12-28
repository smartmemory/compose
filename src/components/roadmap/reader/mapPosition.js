// Keep one project map's framing on the visit that owns it. Comparison and portfolio canvases stay independent.
import { useLayoutEffect, useState } from 'react';

const mounted = new WeakMap();
// Native traversal moves to a different history entry before popstate. Keep
// the last camera per visit in this tab, including across browser refreshes.
const store = 'compose:roadmap:visits';
function readVisits() {
  try { return new Map(JSON.parse(sessionStorage.getItem(store))); }
  catch { return new Map(); }
}
const traversed = readVisits();
function persist() {
  try {
    if (traversed.size) sessionStorage.setItem(store, JSON.stringify([...traversed]));
    else sessionStorage.removeItem(store);
  } catch { /* In-memory traversal still works if storage is unavailable. */ }
}
let sequence = 0;

/** History stores only the map identity, zoom mode and two scroll offsets. */
export function mapPosition(root) {
  return mounted.get(root)?.read();
}

/** Native Back and Forward change history.state before firing popstate. Give the
 * departing canvas a visit ID so its final position can be put back on return. */
export function watchMapVisit(root, save, leave) {
  if (!mounted.has(root)) return;
  const address = location.href;
  const visit = performance.timeOrigin + '/' + ++sequence;
  save(visit);
  const capture = (event) => {
    if (!event.isTrusted || (event.type === 'navigate' && event.navigationType !== 'traverse')) return;
    const map = mapPosition(root);
    if (!map) return;
    traversed.set(visit, map);
    while (traversed.size > history.length) traversed.delete(traversed.keys().next().value);
    persist();
  };
  // Observe native traversal before any room updates, with popstate for older browsers.
  const target = window.navigation ?? window;
  const signal = window.navigation ? 'navigate' : 'popstate';
  target.addEventListener(signal, capture, true);
  window.addEventListener('pagehide', capture);
  return () => {
    window.removeEventListener('pagehide', capture);
    target.removeEventListener(signal, capture, true);
    // Room switches and Reload unmount this reader before the shell writes the next address.
    if (location.href === address && history.state?.reader?.visit === visit && mounted.has(root)) leave();
  };
}

/** Consume a native traversal once. Link visits and page reloads use the saved entry. */
export function visitPlace(place) {
  if (!traversed.has(place?.visit)) return place;
  const map = traversed.get(place.visit);
  traversed.delete(place.visit);
  persist();
  if (place.map && map?.key !== place.map.key) return place;
  return { ...place, map };
}

/** Ignore another project, revision, selection or layout, including old entries without a map. */
export function restoreMapPosition(root, position) {
  const map = mounted.get(root);
  if (!map || position?.key !== map.key) return;
  const { zoom, left, top } = position;
  if (zoom !== null && zoom !== 'fit' && !(Number.isFinite(zoom) && zoom > 0 && zoom <= 2)) return;
  if (Number.isFinite(left) && Number.isFinite(top)) map.restore(position);
}

/** The parent reader restores its visit after the canvas has mounted and centered the selection. */
export function useMapPosition(box, key, zoom, setZoom, center) {
  const [pending, setPending] = useState(null);
  useLayoutEffect(() => {
    const el = box.current;
    const root = key && el?.closest('.rr');
    if (!root) return;
    mounted.set(root, {
      key,
      read: () => ({ key, zoom, left: el.scrollLeft, top: el.scrollTop }),
      restore(position) {
        center.current = null;
        setZoom(position.zoom);
        setPending(position);
      },
    });
    return () => mounted.delete(root);
  }, [box, key, zoom, setZoom, center]);

  // Wait for the restored zoom to size the canvas before the browser clamps the scroll offsets.
  useLayoutEffect(() => {
    if (!pending) return;
    if (key === pending.key) {
      box.current.scrollLeft = pending.left;
      box.current.scrollTop = pending.top;
    }
    setPending(null);
  }, [box, key, pending]);
}
