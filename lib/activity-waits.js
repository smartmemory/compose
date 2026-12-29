/** The service carries the same outstanding waits across an interval that Flow counts at a playhead. */
export function waitKey({ work: w, attempt: a, source, job, step, retry }) {
  // A verified retry of the same launch mark can settle its queue. The event list still shows each retry.
  return JSON.stringify([source, w.workspace, w.project, w.work, a.assignment, a.revision, a.attempt, step,
    source === 'launch' && job ? job : retry]);
}

function sameTransfer(a, b) {
  return a.handoff === b.handoff && a.sender === b.sender && a.recipient === b.recipient;
}

export function updateWaits(waits, row, key = waitKey(row)) {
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
