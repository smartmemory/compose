/**
 * gate-standing.js: where a gate stands, told with every gate that goes out (B-GT1, B-GT2 of the acceptance rows).
 *
 *   version       what an answer has to name (gate-review.js), the version it was decided on, or a hash of the closed record
 *   supersededBy  the id of the later gate that asks the same again, else null
 *   answer        `{ allowed, why }`: would an answer from THIS request be taken? The same checks as the resolve route.
 *                 `allowed: null` when only the answer itself can tell (the computer's own page is recognised on writes only).
 * All three are worked out for one answer. They are never stored and are no part of the review version.
 */
import { createHash } from 'node:crypto';
import { isComposeGateExpired } from '../lib/owner-gates.js';
import { resolveGateTimeoutMs } from '../lib/gate-timeout.js';

import { REPLACED_REVIEW } from '../lib/gate-supersession.js';
export { supersession } from '../lib/gate-supersession.js';

/** `gate` is the finished answer of gateReview(), `supersededBy` the function above. */
export function withStanding(gate, supersededBy) {
  const version = gate.reviewVersion ?? gate.reviewedVersion ?? createHash('sha256').update(JSON.stringify(gate)).digest('hex');
  const replacement = supersededBy(gate);
  const status = replacement && gate.status === 'pending' ? 'superseded' : gate.status;
  return { ...gate, status, version, supersededBy: replacement };
}

const CLOSED = { superseded: REPLACED_REVIEW, expired: 'This gate has expired. Start the step again to be asked again.' };

/** `mayWrite`: true, false or null (only the answer itself can tell), what the sign-in check says about this request. */
export function rightToAnswer(gate, mayWrite, now = Date.now()) {
  if (gate.status !== 'pending') return { allowed: false, why: CLOSED[gate.status] ?? 'This gate is already answered.' };
  if (isComposeGateExpired(gate, now, resolveGateTimeoutMs())) return { allowed: false, why: CLOSED.expired };
  if (mayWrite === false) return { allowed: false, why: 'You are not signed in to answer here. Answer on the computer, or connect this phone again.' };
  return { allowed: mayWrite, why: mayWrite === null ? 'Whether you may answer is checked when you answer.' : null };
}
