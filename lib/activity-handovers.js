// The assignment journal contains both commands and answers. Emit the public
// coordinates of a transition only. Never serialize an input, draft or packet.
import { deliveryId } from './work-mailbox.js';
import { fingerprint } from './work-contracts.js';

const names = new Map([
  ['delivered', 'delivered'], ['accept', 'accepted'], ['block', 'held'],
  ['progress', 'progress'], ['submit', 'submitted'],
]);

export function assignmentActivity(rows) {
  const assignments = new Map(), events = [];
  let unverified = 0;
  for (const { receipt, command, view } of rows) {
    const { change, attempt, context } = command;
    if (!view || !attempt) continue;
    // A work item can have more than one assignment and multiple revisions.
    const work = receipt.subject;
    const key = fingerprint([work, context.request, attempt.assignment]);
    const previous = assignments.get(key);
    if (receipt.outcome !== 'applied' || context.actor !== receipt.actor ||
        fingerprint(attempt) !== fingerprint(view.attempt) || fingerprint(work) !== fingerprint(view.subject) ||
        context.request !== view.request) { unverified++; continue; }
    const base = { source: 'assignment', work, attempt, id: receipt.event, at: receipt.at,
      actor: receipt.actor, evidence: receipt.event, sequence: receipt.version };
    if (change.op === 'offer') {
      const transfer = { handoff: deliveryId(view), sender: receipt.actor, recipient: change.participant };
      if (view.participant !== change.participant || view.state !== 'offered') { unverified++; continue; }
      if (previous?.state === 'retired' && previous.attempt.revision < attempt.revision) {
        events.push({ ...base, id: receipt.event + ':retry', kind: 'retried', previousAttempt: previous.attempt });
      }
      assignments.set(key, { attempt, transfer, state: view.state });
      events.push({ ...base, ...transfer, kind: 'sent' });
      continue;
    }
    if (!previous || fingerprint(previous.attempt) !== fingerprint(attempt) ||
        previous.transfer.recipient !== view.participant) { unverified++; continue; }
    const kind = transition(change.op, previous.state, view.state);
    previous.state = view.state;
    if (!kind) continue;
    if (kind === 'accepted' && previous.transfer.recipient !== receipt.actor) { unverified++; continue; }
    const transfer = kind === 'accepted' || kind === 'delivered' ? previous.transfer : {};
    const evidence = kind === 'delivered' ? change.transportReceipt : receipt.event;
    events.push({ ...base, kind, ...transfer, evidence });
  }
  return { events, unverified };
}

function transition(op, before, after) {
  if (before !== after && ['retired', 'verified'].includes(after)) return after;
  if (before !== after && ['held', 'uncertain'].includes(after)) return 'held';
  if (op === 'bind_run' && after === 'active' && before !== after) return 'started';
  return names.get(op);
}
