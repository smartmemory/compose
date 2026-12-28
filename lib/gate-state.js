/** Shared by the server, stored records and all approval surfaces. */
const verbs = new Map([['approved', 'approve'], ['revised', 'revise'], ['killed', 'kill']]);
export const normalizeGateOutcome = word => verbs.get(word) ?? word;

// The engine closes with 'kill' even when nobody decided. Keep its vocabulary
// for run control, but distinguish these closures everywhere a person reads it.
const closures = new Map([
  ['stopped', 'Build stopped'],
  ['ended', 'Build ended without an answer'],
  ['unanswered', 'Closed without an answer'],
  ['item_killed', 'Item killed before an answer'],
]);

export function gateClosure(gate) {
  if (gate?.status === 'expired') return 'Expired';
  // A later round links back to every earlier request, including those
  // already answered. Only an unanswered request was actually replaced.
  const unanswered = gate?.status === 'pending' || (gate?.status == null && !gate?.resolvedAt && !gate?.outcome);
  if (gate?.status === 'superseded' || (gate?.supersededBy && unanswered)) return 'Replaced';
  if (gate?.resolvedBy !== 'system' || normalizeGateOutcome(gate.outcome) !== 'kill') return null;
  if (gate.closeReason) return closures.get(gate.closeReason) ?? null;
  // Display only, for stored V2.0 records predating closeReason. A person's comment is never a closure.
  if (gate.comment === 'The build was stopped before an answer.') return closures.get('stopped');
  if (gate.comment === 'The build ended before an answer.' || gate.comment === 'It ended before an answer counted.') return closures.get('ended');
  if (gate.comment === 'The feature was killed before an answer.') return closures.get('item_killed');
  return null;
}

// Expiry and replacement close a request without an answer or a resolution
// timestamp. Only records with no status still use the timestamp fallback.
export const isPendingGate = gate => !!gate && !gate.supersededBy &&
  (gate.status === 'pending' || (gate.status == null && !gate.resolvedAt));

export const isPastGate = gate => !isPendingGate(gate) && Boolean(gate?.resolvedAt || gateClosure(gate));
