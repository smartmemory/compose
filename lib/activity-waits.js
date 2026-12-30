/** The service carries the same outstanding waits across an interval that Flow counts at a playhead. */
export function waitKey({ work: w, attempt: a, source, job, step, retry }) {
  // A verified retry of the same launch mark can settle its queue. The event list still shows each retry.
  return JSON.stringify([source, w.workspace, w.project, w.work, a.assignment, a.revision, a.attempt, step,
    source === 'launch' && job ? job : retry]);
}

function sameTransfer(a, b) {
  return a.handoff === b.handoff && a.sender === b.sender && a.recipient === b.recipient;
}

// Only corroborated launches reach this reader. Stratum numbers attempts per
// run and step. A newer one supersedes the old mark even if its label changes.
const launchStep = ({ work, attempt, step }) =>
  JSON.stringify([work.workspace, work.project, attempt.assignment, step]);

export function waitingAt(rows, time) {
  const waits = new Map(), revisions = new Map();
  for (const row of rows) {
    if (row.source === 'launch') {
      const step = launchStep(row);
      revisions.set(step, Math.max(revisions.get(step) ?? 0, row.attempt.revision));
      // A refusal is evidence of a past outcome. Only a queue receipt promises a retry.
      if (row.kind === 'held') continue;
    }
    updateWaits(waits, row, row.wait ?? waitKey(row));
  }
  return [...waits.values()].filter(receipts => {
    const row = receipts.at(-1);
    return row.source !== 'launch' || (row.attempt.revision === revisions.get(launchStep(row)) &&
      !(time > Date.parse(row.queueUntil)));
  });
}

function updateWaits(waits, row, key) {
  if (row.kind === 'delivered') {
    const sent = waits.get(key)?.find(r => r.kind === 'sent' && sameTransfer(r, row));
    waits.set(key, sent ? [sent, row] : [row]);
  } else if (row.kind === 'accepted') {
    if (waits.get(key)?.some(r => sameTransfer(r, row))) waits.delete(key);
  } else if (['sent', 'held', 'queued', 'submitted'].includes(row.kind)) {
    waits.set(key, [row]);
  } else if (['retired', 'progress', 'verified', 'started', 'ended', 'failed', 'landed', 'dequeued'].includes(row.kind)) {
    waits.delete(key);
  }
}
