import { useEffect, useRef } from 'react';
import { notify, notifyOver } from '../../components/cockpit/NotificationBar.jsx';
import { itemTitle } from '../../../lib/item-record.js';
import { gateItemFinder } from '../../components/roadmap/reader/decisionPaths.js';

/**
 * useMonitorEvents — maps build/gate state transitions to compose:notify alerts.
 *
 * Called from MobileApp shell (uses the already-lifted hooks' data — no extra
 * WS connections).
 *
 * Detection logic:
 * - New gate id appearing in `gates` after first load (skips initial population)
 *   → notify('Gate pending: <item title>', 'warn', 0) [sticky], once the items are read, so that it can name one
 * - active build status transitions per flowId:
 *   → to 'failed':             notify('Build failed: <featureCode>', 'error', 0) [sticky]
 *   → to 'complete'/'completed': notify('Build complete: <featureCode>', 'info', 4000)
 *
 * @param {object} params
 * @param {object|null} params.active — active build from useActiveBuild
 * @param {Array}  params.gates       — pending gates from usePendingGates
 * @param {Array}  params.items       — vision items from useRoadmapItems (for gate title lookup)
 * @param {boolean} params.itemsLoading — the items are not read yet
 */
export default function useMonitorEvents({ active, gates, items, itemsLoading = false }) {
  // null = not yet initialized; after first non-empty render → Set of known ids
  const seenGateIds = useRef(null);
  // Questions with a notice on the screen: it goes when the question is answered or closed.
  const alerted = useRef(new Set());

  // Previous build status per flowId → Map<flowId, status>
  const prevBuildStatus = useRef(new Map());

  // ── Gate monitoring ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!Array.isArray(gates)) return;
    if (itemsLoading && seenGateIds.current !== null) return;

    if (seenGateIds.current === null) {
      // First render: seed the set without alerting
      seenGateIds.current = new Set(gates.map(g => g.id));
      return;
    }

    const open = new Set(gates.map(g => g.id));
    for (const id of alerted.current) {
      if (open.has(id)) continue;
      alerted.current.delete(id);
      notifyOver(id);
    }
    const itemOf = gateItemFinder(Array.isArray(items) ? items : []);
    for (const gate of gates) {
      if (!seenGateIds.current.has(gate.id)) {
        seenGateIds.current.add(gate.id);
        // Named as in the cockpit's alerts: of two items with one code, neither.
        const name = itemTitle(itemOf(gate)) || gate.featureCode;
        notify(name ? `Gate pending: ${name}` : 'A gate needs your answer. Open Agents.', 'warn', 0, gate.id);
        alerted.current.add(gate.id);
      }
    }
  }, [gates, items, itemsLoading]);

  // ── Build status transition monitoring ────────────────────────────────────
  useEffect(() => {
    if (!active || !active.flowId) return;

    const prev = prevBuildStatus.current.get(active.flowId);
    const curr = active.status;

    if (prev !== undefined && prev !== curr) {
      if (curr === 'failed') {
        notify(`Build failed: ${active.featureCode || active.flowId}`, 'error', 0);
      } else if (curr === 'complete' || curr === 'completed') {
        const left = active.uncommittedCount;
        const name = active.featureCode || active.flowId;
        if (left > 0) notify(`Build ended: ${name}. ${left} changed ${left === 1 ? 'file is' : 'files are'} not in a commit.`, 'warn', 0);
        else notify(`Build complete: ${name}`, 'info', 4000);
      }
    }

    prevBuildStatus.current.set(active.flowId, curr);
  }, [active]);
}
