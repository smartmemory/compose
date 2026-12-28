// Keep one project map's framing on the visit that owns it. Comparison and portfolio canvases stay independent.
import { useLayoutEffect, useState } from 'react';

const mounted = new WeakMap();

/** History stores only the map identity, zoom mode and two scroll offsets. */
export function mapPosition(root) {
  return mounted.get(root)?.read();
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
