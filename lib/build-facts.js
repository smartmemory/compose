/**
 * build-facts.js: two facts of the active build record that every page reads: which revision of the workflow the run
 * works by, and the last event the engine accepted.
 */

/** Said in an answer where the record of the build has no such fact (it was written before Compose kept it). */
export const NOT_RECORDED = 'not recorded';

const NOT_ACCEPTED = new Set(['failed', 'skipped']);

/**
 * The last step of the record as a verified event. Only for a step the engine took: a step it gave back (`refused`), a
 * failed or a skipped one proves nothing, so the event before stays.
 */
export function lastVerified(state, { refused = false } = {}) {
  const last = state.steps?.at(-1);
  if (!last || refused || NOT_ACCEPTED.has(last.status)) return state.lastVerified;
  return { step: last.id, status: last.status, at: new Date().toISOString() };
}

/** The record as an answer gives it: a missing fact is named as missing. */
export function withBuildFacts(record) {
  return record && { ...record, workflowRevision: record.workflowRevision ?? NOT_RECORDED,
    lastVerified: record.lastVerified === undefined ? NOT_RECORDED : record.lastVerified };
}
