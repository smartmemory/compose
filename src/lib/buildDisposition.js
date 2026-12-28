/** A workflow can finish while the work still needs review. Cancellation
 * and failure take precedence over an earlier completion decision. */
export function buildDisposition(build) {
  const status = build?.status;
  if (build?.completionHeld && (status === 'complete' || status === 'completed')) return 'review';
  return status;
}

export function buildLabel(build) {
  const status = buildDisposition(build);
  return status === 'review' ? 'needs review' : status || 'unknown';
}
