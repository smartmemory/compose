// Host-only handoff of one policy decision under the work journal's writer lock.
// The internal binding travels directly to the launcher, never to a requesting client.
import { checkRequest } from './work-execution.js'
import { claimsOf, isOpen } from './work-execution-claims.js'
import { requireIdentity } from './work-execution-evidence.js'
import { packageEvaluator, snapshotOf } from './work-execution-policy.js'
import { isRequest } from './work-execution-records.js'
import { requireEnabled, TEST_MODE } from './work-execution-settings.js'
import { matchingStops, requireLane, targetOf } from './work-execution-stops.js'

export function buildGrant(all, events, p) {
  const settings = requireEnabled(p.execution)
  if (settings.mode !== TEST_MODE || settings.writes === false || settings.policy?.enabled !== true)
    throw Error('Build dispatch requires an enabled test host and policy')
  const identity = requireIdentity(p, ['dispatch'])
  const executors = Object.keys(settings.authority ?? {}).filter(id => settings.authority[id]?.roles?.includes('dispatch'))
  const decision = events.at(-1), view = decision?.view
  if (executors.length !== 1 || executors[0] !== identity.participant || identity.participant !== view?.participant)
    throw Error('Build dispatch needs exactly one assigned worker')
  const origin = events.findLast(isRequest), request = origin?.command.change
  if (request?.step !== 'build' || !origin.issuedAttempt) throw Error('No build request for this assignment')
  requireLane(identity, request.action.lane)
  if (matchingStops(all, targetOf(origin)).length) throw Error('A human stop holds this build')
  if (claimsOf(events).some(isOpen)) throw Error('Earlier dispatch still unresolved')
  const { op, entry } = decision.command.change
  if (!decision.command.service || op !== 'execution_decision' || entry.verdict !== 'allow' ||
      entry.requestEvent !== origin.receipt.event || entry.workflowRevision !== view.workflowRevision)
    throw Error('No current build allow for this assignment')
  checkRequest(origin.command, view, p)
  if (snapshotOf(all, events, origin, p, packageEvaluator()) !== decision.detail.snapshot)
    throw Error('Stale build permission: evaluate again')
  return { assignment: { request:view.request, attempt:view.attempt },
    subject: origin.receipt.subject, attempt: origin.issuedAttempt, allowEvent: decision.receipt.event,
    participant: identity.participant, plan: view.plan, planHash: view.planHash, brief: request.action.input,
    step: request.step, lane: request.action.lane, workflowRevision: entry.workflowRevision }
}
