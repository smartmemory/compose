// The legacy result format stays readable. A private executor observation pins a possible
// worker's first mark and records the final evidence before publishing that result.

// === 1. IMPORTS ===
import { isDeepStrictEqual as same } from 'node:util'
import { hash } from './roadmap-journal.js'
import { roadmapScope } from './roadmap-host.js'
import { checkBinding } from './replan-contract.js'
import { validLaunchOrigin } from './launch-origin.js'
import { validMark } from './launch-mark.js'
export { validMark }

// === 2. CONSTANTS ===
const sha = /^[a-f0-9]{64}$/
const text = value => typeof value === 'string' && !!value.trim()

// === 3. CLAIMS ===
/** Check the immutable input before a replay or an import. Runtime fields are separate. */
export function verifyBoundClaim(row) {
  const { at, machine, state, digest, ...command } = row
  if (row.bound === undefined && !row.executor && !row.binding) return
  const binding = row.binding
  if (row.bound !== true || state !== 'pending' || !Number.isFinite(Date.parse(at)) ||
      !binding || binding.kind !== 'attempt-binding' || binding.subject?.workspace !== row.workspace ||
      binding.request !== row.request || binding.unit !== row.unit || binding.lane !== row.lane ||
      binding.brief?.sha256 !== row.briefSha256 || binding.retryOf !== row.retryOf ||
      !machine || row.executor?.local !== machine || hash(command) !== digest)
    throw Error('Invalid bound launch claim')
}

/** Expose only ordinary launch fields to existing list and status readers. */
export function publicLaunch(row) {
  if (!row.bound) return row
  const { binding, executor, observation, execution, placement, ...summary } = row
  if (placement) {
    summary.digest = placement.approvalDigest
    summary.reviewedStart = true
    summary.executionVerified = !!execution
  }
  return summary
}

/** A run link names this exact worker and the engine's dispatch digest. Never copy tokens. */
export function executionProof(binding, mark, value) {
  if (!value) return null
  const { request, run, step, dispatchSha256 } = value
  const proof = { request, mark, run, step, dispatchSha256 }
  if (!same(value, proof) || request !== binding.request || !text(run) || !text(step) ||
      typeof dispatchSha256 !== 'string' || !sha.test(dispatchSha256) ||
      (binding.wave && (run !== binding.wave.run || step !== binding.wave.step))) return null
  return proof
}

// === 4. OBSERVATIONS ===
/** A terminal state or an observed mark can never be replaced by another. */
export function observationFor(row, answer) {
  const { phase, mark, execution = null } = answer
  const prior = row.observation
  if (prior && (prior.mark !== mark || (prior.phase !== 'dispatched' && prior.phase !== phase) ||
      (prior.execution && !same(prior.execution, execution)))) return prior
  const body = { digest: row.digest, phase, mark, execution }
  const observation = { ...body, checksum: hash(body) }
  verifyObservation(row, observation)
  return observation
}

/** A pending observation can outlive a crash just before the legacy result was written. */
export function verifyObservation(row, observation, result) {
  if (!row.bound) {
    if (observation) throw Error('Unexpected launch observation')
    return
  }
  if (observation === null && !result) return
  const { digest, phase, mark, execution, checksum } = observation ?? {}
  if (!observation || digest !== row.digest || !['accepted', 'dispatched', 'refused'].includes(phase) ||
      !(phase === 'refused' && mark === null || validMark(row.label, mark)) ||
      (execution !== null && (phase !== 'accepted' || !executionProof(row.binding, mark, execution))) ||
      checksum !== hash({ digest, phase, mark, execution }) ||
      !same(observation, { digest, phase, mark, execution, checksum })) throw Error('Invalid executor observation')
  if (result && !same(result, boundOutcome(row, observation, result.answeredAt)))
    throw Error('Launch result and executor proof disagree')
}

/** Publish a proven result in the existing launch receipt format. */
export function boundOutcome(row, observation, answeredAt) {
  if (observation?.phase === 'refused')
    return { state: 'refused', answeredAt, reason: 'The executor confirmed that this request did not start.' }
  if (!observation?.execution) return null
  return { state: 'accepted', answeredAt, verifiedBrief: row.briefSha256, job: row.label, session: row.lane, mark: observation.mark }
}

// === 5. HISTORICAL STATUS ===
/** Only the scoped, single-request lookup can add these details. The claim and
 * executor observation have already passed readClaim's digest and result checks.
 * Losing access to extra history must never erase an accepted start. */
export function launchOrigin(root, row) {
  if (!row.bound || !row.placement || row.state !== 'accepted' || !row.execution) return null
  try {
    const { subject, plan, admission, attempt, workflowRevision } = checkBinding(row.binding)
    const { workspace, project, work } = subject
    if (row.executor.root !== root || row.feature !== project + ':' + work || plan.step !== work ||
        row.executor.machine !== admission.machine || row.placement.estimate.evaluatedAt !== admission.evaluatedAt ||
        Date.parse(admission.evaluatedAt) > Date.parse(row.at) || Date.parse(row.at) >= Date.parse(admission.expiresAt) ||
        !executionProof(row.binding, row.mark, row.execution)) return null
    roadmapScope(root, subject).assertOwned(work)
    // Keep accounts, host labels, grants and raw engine evidence private. References
    // are stable within one project and cannot be used to start or stop a worker.
    const origin = {
      planVersion: plan.base_version, workflowRevision, run: row.execution.run, step: row.execution.step,
      admittedAt: admission.evaluatedAt,
      executorRef: hash(['executor', workspace, project, admission.machine]),
      attemptRef: hash(['attempt', subject, attempt]),
    }
    return validLaunchOrigin(origin) ? origin : null
  } catch {
    return null
  }
}
