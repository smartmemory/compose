// COMP-WORK-CONTROL-1 1.5. Headless recovery on startup and on each scheduled wake.
// It asks the policy again where the facts moved and looks at claims without a final result.
// It never claims, so no wake can start a push.
import { claimsOf, isOpen } from './work-execution-claims.js'
import { isRequest } from './work-execution-records.js'
import { requireEnabled } from './work-execution-settings.js'

/** Is there anything here for a wake to do? A host without execution stays untouched. */
export function recoverable(execution) {
  try { return requireEnabled(execution).writes !== false } catch { return false }
}

/** Open claims, and the newest merge or step request of each step that is not finished. */
export function executionWork(events) {
  const claims = claimsOf(events), latest = new Map(), view = events.at(-1)?.view
  for (const e of events) if (isRequest(e)) latest.set(e.command.change.step, e)
  const live = view && ['accepted', 'active'].includes(view.state)
  const landed = e => Object.keys(e.command.change.action.targets ?? {}).every(name =>
    claims.some(c => c.attempt === e.issuedAttempt.attempt && c.repository === name && c.status === 'succeeded'))
  return { claims: claims.filter(isOpen).map(c => c.event),
    attempts: live ? [...latest.values()].filter(e => e.command.change.step !== 'merge' || !landed(e)).map(e => e.issuedAttempt.attempt) : [] }
}

/** Reconcile first: a decision made before it would be stale at once. One failure never stops
 * the rest, and is returned to the caller. `controller` is the system handle. */
export async function recoverExecution(controller, { evaluator } = {}) {
  const done = { reconciled: 0, evaluated: 0, errors: [] }
  const attempt = async (name, work, fn) => {
    try { if (await fn()) done[name]++ } catch (error) { done.errors.push(work + ': ' + error.message) }
  }
  for (const { work, claims } of controller.executionWork())
    for (const claimEvent of claims) await attempt('reconciled', work, () => controller.reconcileExecution({ work, claimEvent }))
  for (const { work, attempts } of controller.executionWork())
    for (const id of attempts) await attempt('evaluated', work, () => evaluated(controller, work, id, evaluator))
  return done
}

// A repeated question returns its old row. Only a new hold without an answer is worth a warning.
async function evaluated(controller, work, attempt, evaluator) {
  const before = controller.status(work).version
  const { receipt, entry } = await controller.evaluateExecution({ work, attempt }, evaluator ? { evaluator } : {})
  if (receipt.version <= before) return false
  if (entry.failure) console.warn('[compose] Execution held for ' + work + ': ' + entry.reason)
  return true
}
