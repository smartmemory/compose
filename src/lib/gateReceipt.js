// A lost response can establish what was recorded, never who sent it.
import { gateClosure, normalizeGateOutcome } from '../../lib/gate-state.js';

const labels = new Map([['approve', 'Approved'], ['revise', 'Revision requested'], ['kill', 'Stopped']]);

/** Keep only outcome evidence from a second, scoped read. Never use an earlier snapshot. */
export function gateReadback(ref, gate, workspace, records) {
  if (!ref?.workspaceId || ref.workspaceId !== workspace || workspace !== records ||
      !gate || gate.error || gate.id !== ref.gateId) return null;
  const { id, status, outcome, reviewedVersion, resolvedAt } = gate;
  return { id, status, outcome, reviewedVersion, resolvedAt, closure: gateClosure(gate) };
}

/** Report the actual answer. An expired or withdrawn gate does not prove a decision. */
export function approvalResult(reply, id, version, request) {
  const checked = reply?.checkedGate;
  const direct = !!reply && !reply.error && !reply.alreadyResolved;
  if (!version || !id || reply?.workspaceMismatch || reply?.inFlight) return null;
  if (!direct && checked?.id === id && checked.status === 'pending' && !checked.closure) return null;
  if (!direct && checked?.id === id && checked.closure) return { id, label: checked.closure, note: 'No answer recorded.' };
  const action = normalizeGateOutcome(direct ? reply.gateOutcome : checked?.outcome);
  const when = direct ? reply.resolvedAt : checked?.resolvedAt;
  const exact = direct
    ? reply.gateId === id && reply.reviewedVersion === version && action === normalizeGateOutcome(request)
    : checked?.id === id && checked.status === 'resolved' && checked.reviewedVersion === version;
  if (!exact || !labels.has(action) || !Number.isFinite(Date.parse(when))) {
    return { id, label: 'Result unconfirmed', note: 'Check the approval before trying again.', uncertain: true };
  }
  const note = direct ? '' : reply.alreadyResolved ? 'Already answered. Your response was not applied.' :
    'Verified from the saved record. The original reply was unavailable.';
  return { id, version, label: labels.get(action), when, note };
}
