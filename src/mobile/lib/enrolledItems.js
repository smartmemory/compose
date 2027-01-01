/**
 * enrolledItems.js: the records an enrolled project keeps in its shared roadmap, for the lists of the phone. They are shown
 * and never changed from here. `why` = they could not be read, so a list may not call itself empty.
 * `absent` = listed projects without their roadmap folder: the other records are all there.
 */
import { wsFetch } from '../../lib/wsFetch.js';

export async function readEnrolledItems() {
  try {
    const res = await wsFetch('/api/vision/enrolled-items');
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return { items: Array.isArray(data?.items) ? data.items : [], why: data?.why ?? null, absent: Array.isArray(data?.absent) ? data.absent : [] };
  } catch (err) {
    return { items: [], why: err?.message || 'not read', absent: [] };
  }
}
