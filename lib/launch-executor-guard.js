// Host-only identity and authority checks. No decision based on dates or PID data can
// retire an existing worker. New starts also have to pass the project's final check.

// === 1. IMPORTS ===
import { userInfo } from 'node:os'
import { realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { machineId } from './roadmap-launch-receipts.js'
import { fingerprint } from './work-contracts.js'
import { latestReceipt } from './work-recovery-receipts.js'
import { linkStatus } from './reviewed-job.js'
import { liveReceipts } from './roadmap-dispatch.js'
import { executorInputsDigest } from './launch-executor-protocol.js'

const fields = new Set(['request', 'workspace', 'feature', 'unit', 'label', 'lane', 'model', 'wave',
  'briefSha256', 'digest', 'expires', 'retryOf', 'revision', 'review'])

// === 2. HOST AND OPERATION ===
/** Authenticate the reader and freeze both the actual local identity and configured launcher. */
export function executorIdentity(root, subject, host) {
  const { cfg, machine, account, canRead } = host
  const { python, scriptsDir, unitsDir, queuesDir, cwd } = cfg
  if (realpathSync(root) !== root || cwd !== root || ![scriptsDir, unitsDir, queuesDir].every(isAbsolute) ||
      typeof python !== 'string' || !python.trim() || typeof machine !== 'string' || !machine.trim() ||
      userInfo().username !== account || canRead?.({ root, subject: structuredClone(subject) }) !== true)
    throw Error('Bound executor access denied')
  return { root, machine, account, local: machineId(), config: fingerprint({ python, scriptsDir, unitsDir, queuesDir, cwd }) }
}

/** Persist hashes of the server inputs, never the launch command, authorization or raw run token. */
export function boundProposal({ summary, entry, binding, placement }, cfg, executor, argv) {
  const { subject, admission, wave, attempt } = binding
  if (Object.keys(summary).some(key => !fields.has(key)) || binding.step !== 'build' ||
      binding.request === attempt.attempt || binding.request === binding.retryOf ||
      binding.allowEvent === binding.revisionEvent || admission.machine !== executor.machine ||
      summary.request !== binding.request || summary.workspace !== subject.workspace ||
      ![subject.work, subject.project + ':' + subject.work].includes(summary.feature) ||
      (summary.review && !same(summary.review.subject, subject)) || summary.retryOf !== binding.retryOf ||
      entry.id !== binding.unit || summary.unit !== entry.id || summary.label !== entry.label ||
      summary.model !== entry.model || summary.lane !== entry.lane || entry.lane !== binding.lane ||
      summary.wave !== (wave ? wave.wave + ' / ' + wave.step : null) ||
      (wave ? entry.wave?.wave !== wave.wave || entry.wave.step !== wave.step || entry.approvalWave !== wave.approval :
        entry.kind !== 'unit') || !/^[a-f0-9]{64}$/.test(summary.digest) ||
      summary.briefSha256 !== binding.brief.sha256 || executorInputsDigest(entry, cfg) !== binding.executorInputs.sha256)
    throw Error('Bound start inputs disagree')
  const command = { ...summary, bound: true, binding, ...(placement && { placement }),
    executor: { ...executor, input: fingerprint({ entry, summary, argv }) } }
  delete command.digest
  return { ...command, digest: fingerprint(command) }
}

/** Recheck the executor and live reservation after the final host check and at handoff. */
export function freshHandoff(root, proposal, host) {
  const { binding, executor: { input, ...expected }, expires } = proposal
  if (!same(executorIdentity(root, binding.subject, host), expected)) throw Error('Bound executor changed')
  const now = Date.now()
  if (!Number.isSafeInteger(expires) || expires <= now || !(Date.parse(binding.admission.evaluatedAt) <= now &&
      now < Date.parse(binding.admission.expiresAt))) throw Error('Start approval or reservation expired or not current')
}

// === 3. WHOLE-WORK PROTECTION ===
/** Compare the complete chain, including earlier assignments and terminal refusals. */
export function retryFor(root, subject, claims, host) {
  const prior = claims.filter(row => row.bound && same(row.binding.subject, subject))
  const followed = new Set(prior.map(row => row.retryOf))
  const outstanding = prior.filter(row => !followed.has(row.request))
  const [last] = outstanding
  if (outstanding.length !== Number(prior.length>0) || prior.some(row => row.state === 'pending') ||
      last && !(last.state === 'refused' || cancelled(root, last, host)))
    throw Error('Check the previous bound start before continuing')
  return { prior, last }
}

export function checkPrevious(root, proposal, claims, host) {
  const { binding, unit, lane } = proposal
  const { prior, last } = retryFor(root,binding.subject,claims,host)
  if (binding.retryOf !== last?.request) throw Error('Check the previous bound start before continuing')
  for (const row of claims) {
    if (row.bound && (row.binding.attempt.attempt === binding.attempt.attempt ||
        row.binding.allowEvent === binding.allowEvent || row.binding.admission.reservation === binding.admission.reservation))
      throw Error('Start requires a fresh attempt, grant and reservation')
  }
  const live = liveReceipts(claims)
  if (live.some(row => !prior.includes(row) && (row.unit === unit || row.state === 'pending' && row.lane === lane ||
      !row.bound && sameLegacyWork(row, binding.subject))))
    throw Error('Check the previous start before continuing')
}

/** Preserve old unqualified starts when a feature later gains its project prefix. */
function sameLegacyWork(row, subject) {
  if (row.workspace !== subject.workspace) return false
  if (row.review?.subject) return same(row.review.subject, subject)
  return [subject.work, subject.project + ':' + subject.work].includes(row.feature)
}

/** Assignment retirement is separate. Require exact cancellation evidence from the scoped receipt sequence. */
function cancelled(root, row, host) {
  if (row.state !== 'accepted') return false
  if (row.placement) {
    const {jobResult} = linkStatus(root,row)
    return jobResult?.outcome==='cancelled' && jobResult.recorded && jobResult.retired
  }
  if (!host.retiredAssignment) return false
  const view = host.retiredAssignment({ root, binding: structuredClone(row.binding), mark: row.mark })
  // The issued execution token differs from the assignment token. Join by assignment revision,
  // plan, participant and exact worker mark, then verify the full assignment receipt chain.
  if (!view || view.state !== 'retired' || view.permission !== 'execute' || view.executorOutcome !== 'cancelled' ||
      view.jobMark !== row.mark || view.attempt?.assignment !== row.binding.attempt.assignment ||
      view.attempt?.revision !== row.binding.attempt.revision ||
      !['subject', 'participant', 'plan', 'planHash'].every(key => same(view[key], row.binding[key]))) return false
  const receipt = latestReceipt(root, view)
  return receipt?.outcome === 'cancelled' && receipt.jobMark === row.mark &&
    receipt.sequence === view.executorSequence && same(receipt.proof, view.executorProof)
}
