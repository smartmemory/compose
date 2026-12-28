import { lstatSync } from 'node:fs';

// Use high resolution metadata for cache invalidation. These stamps stay in
// the private file manifest, never in the browser payload or content revision.
export function fileVersion(file) {
  const st = lstatSync(file, { bigint: true, throwIfNoEntry: false });
  return st ? [st.dev, st.ino, st.ctimeNs, st.mtimeNs, st.size].join(':') : null;
}
