/**
 * gateDecision.js — COMP-UI-GATES-IN-DRAWER-1 fix r3 (delta 2 H1): the one rule for every surface that opens a gate
 * decision (Home, graph popover, item panel, ops strip; the alert drawer's row already carries its scope).
 *
 *  1. At OPEN (the click that shows the confirmation, the reason form, or a one-click send) the opener captures the
 *     scoped reference of the gate it is showing: `composeGateRef(<workspace whose records are shown>, gateId)`.
 *  2. At CONFIRM it asks `refusalNow(ref)`; a refusal keeps the dialog or form and its typed reason and shows the
 *     message ("Project changed ..."), and nothing is sent.
 *  3. The send names the captured workspace (`decisionOpts(ref)`); the store refuses a missing or stale one again, so a
 *     switch landing between the check and the send still sends nothing.
 *
 * The reference also carries the version of the gate as it was at open, so the service refuses a decision on a gate or
 * file that changed while the form was open. These surfaces do not show the file: when it is no longer the one the gate
 * was opened with, the decision is made where it can be read (the gate's row under Alerts).
 */
import { useVisionStore } from '../useVisionStore.js';
import { unreadChange } from '../../../lib/gateFile.js';
import { composeGateRef } from '../../cockpit/notify/gatePublishers.js';

const shownGate = (gateId) => useVisionStore.getState().gates?.find((g) => g.id === gateId);

/** The workspace whose gate records are shown right now (the server's stamp on the store's snapshot). */
export const useShownGateScope = () => useVisionStore((s) => s.snapshotWorkspace);

/** 1. The scoped reference captured when a decision is opened. */
export function captureGateRef(shownWorkspaceId, gateId) {
  const ref = composeGateRef(shownWorkspaceId, gateId);
  const reviewVersion = shownGate(gateId)?.reviewVersion;
  return ref && reviewVersion ? { ...ref, reviewVersion } : ref;
}

/** 2. Why the decision opened as `ref` may not be sent now, or null. */
export const refusalNow = (ref) => useVisionStore.getState().gateDecisionRefusal(ref) ?? unreadChange(shownGate(ref?.gateId));

/** 3. The options every opener passes to `resolveGate`: the captured workspace and version, never the current ones. */
export function decisionOpts(ref) {
  const unread = unreadChange(shownGate(ref?.gateId));
  return {
    workspaceId: ref?.workspaceId ?? null,
    ...(ref?.reviewVersion && { reviewVersion: ref.reviewVersion }),
    ...(unread && { unread }),
  };
}
