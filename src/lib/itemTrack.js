/**
 * itemTrack.js — the track a roadmap item belongs to (COMP-UI-AUDIT-FIXES-1, row 23).
 *
 * The stored field is `item.group`: the server's graph export reads it as the track
 * (lib/roadmap-graph/vision-adapter.js `track: it.group || 'standalone'`) and the item
 * detail panel edits it. The cockpit used to parse "Track: x" out of the free-text
 * description, so editing a description silently moved or dropped an item.
 *
 * @returns {string|null} lower-cased group, or null when the item has none
 */
export function itemTrack(item) {
  const g = item?.group;
  return typeof g === 'string' && g.trim() ? g.trim().toLowerCase() : null;
}
