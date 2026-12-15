// COMP-OVERVIEW-1 fix r1 (plan, Release evidence: Capacity recovery): a failed fleet refresh keeps the last good reading
// only for the workspace it was read in. The fleet poll is one loop for the page (src/lib/fleetPoller.js); this module
// remembers, per workspace, the time of the last whole reading that workspace showed.
//
// 1. keptFor: the pure rule
// 2. useWorkspaceFleet: the hook the host reads the fleet through
const goodBy = new Map(); // workspace key -> fetchedAt of the last whole reading shown there

// ---- 1. The rule ------------------------------------------------------------------------------------------------------
/**
 * `fleet` is the poller's source state ({data, error, stale, fetchedAt, ...}); `goodAt` the fetchedAt of the last whole
 * reading this workspace showed. A kept reading this workspace never showed (another workspace's) is dropped: no data,
 * not stale, so the page says there is no reading rather than showing someone else's.
 */
export function keptFor(fleet, goodAt) {
  if (!fleet?.stale) return fleet;
  if (goodAt != null && fleet.fetchedAt === goodAt) return fleet;
  return { ...fleet, data: null, stale: false, fetchedAt: null };
}

// ---- 2. The hook ------------------------------------------------------------------------------------------------------
export function useWorkspaceFleet(fleet, workspaceKey) {
  const key = workspaceKey ?? '';
  if (fleet?.data && !fleet.error && !fleet.loading) goodBy.set(key, fleet.fetchedAt);
  return keptFor(fleet, goodBy.get(key));
}

/** Test seam: forget every workspace's last whole reading. */
export function resetWorkspaceFleet() {
  goodBy.clear();
}
