// Small public contract shared by the status reader and the receipt dialog.
// These are historical labels. They are never inputs to approval or dispatch.
// A recorded run, step or workflow name may also hold spaces and slashes. It may start with one, never be only those.
const name = value => typeof value === 'string' && /^[a-zA-Z0-9 /][a-zA-Z0-9_.: /-]{0,127}$/.test(value) && /[a-zA-Z0-9]/.test(value)
const reference = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

export function validLaunchOrigin(value) {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 7) return false
  const { planVersion, workflowRevision, run, step, admittedAt, attemptRef, executorRef } = value
  return Number.isSafeInteger(planVersion) && planVersion > 0 &&
    [workflowRevision, run, step].every(name) && reference(attemptRef) && reference(executorRef) &&
    typeof admittedAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(admittedAt) &&
    Number.isFinite(Date.parse(admittedAt))
}
