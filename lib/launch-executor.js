// Host-only G4 launch authority. A replay checks the original body, then takes the lookup
// path. No recovery path can start a worker, consume an output or clear a stop.

// === 1. IMPORTS ===
import { realpathSync } from 'node:fs'
import { isDeepStrictEqual as same } from 'node:util'
import { buildArgv } from './launch-scope.js'
import { checkBinding } from './replan-contract.js'
import { claimBoundStart, observeBoundStart, privateLaunchReceipt, privateLaunchReceipts, restoreHold } from './roadmap-launch-receipts.js'
import { boundProposal, checkPrevious, executorIdentity, freshHandoff } from './launch-executor-guard.js'
import { executionProof } from './launch-executor-proof.js'
import { executorAnswer, lookupArgs, requireExecutor } from './launch-executor-protocol.js'
export { executorInputsDigest } from './launch-executor-protocol.js'

// === 2. PUBLIC HOST OPERATIONS ===
/** The sole move from an approved, server-prepared binding to a local v1 worker. */
export async function startBound(root, input, host) {
  // 1. Bind the complete reviewed inputs before consulting an existing request.
  const prepared = normalize(input)
  const { binding, entry, summary } = prepared
  const executor = executorIdentity(root, binding.subject, host)
  const argv = buildArgv(entry, host.cfg, binding.brief.sha256,
    { request: binding.request, workspace: binding.subject.workspace })
  const proposal = boundProposal(prepared, host.cfg, executor, argv)
  const existing = original(root, binding.request)
  if (existing) return replay(root, existing, proposal, host)
  if (typeof host.authorize !== 'function' || typeof host.evidence !== 'function')
    throw Error('Missing bound start authority or evidence reader')
  await requireExecutor(host, binding.wave)

  // 2. Recheck the shared ledger and host policy under the same lock as the handoff.
  let launched
  const take = () => claimBoundStart(root, proposal, {
    held(claims) {
      freshHandoff(root, proposal, host)
      checkPrevious(root, proposal, claims, host)
      if (host.authorize(structuredClone({ root, binding, summary, entry, claims })) !== true)
        throw Error('Bound start authorization denied')
      freshHandoff(root, proposal, host)
    },
    launch() {
      // A crash or timeout after publication keeps this exact claim, even before spawn.
      try {
        freshHandoff(root, proposal, host)
        launched = host.execute(argv)
      } catch { launched = null }
    },
  })
  // A reviewed start also serializes the final check and spawn with the owner,
  // work and capacity writers. The process response is awaited after unlocking.
  const seen = host.withHandoff ? host.withHandoff(take) : take()
  if (seen) return replay(root, seen, proposal, host)

  // 3. Only an exact executor answer can change a pending claim.
  const result = await Promise.resolve(launched).catch(() => null)
  return recordAnswer(root, original(root, binding.request), result, host, false)
}

/** Authenticated, scoped lookup only. No current admission or fresh launch authorization is needed. */
export async function recoverBound(root, input, host) {
  const subject = structuredClone(input.subject)
  const request = requestId(input.request)
  const identity = executorIdentity(root, subject, host)
  const row = original(root, request)
  if (!row?.bound || !same(row.binding.subject, subject)) return null
  const { input: digest, ...expected } = row.executor
  if (!same(identity, expected)) throw Error('Check this request on its original executor')
  if (row.state !== 'pending') return row
  if (row.observation?.phase === 'refused' || row.observation?.execution)
    return observeBoundStart(root, row, null)
  let result
  try {
    await requireExecutor(host, row.binding.wave)
    if (!same(executorIdentity(root, subject, host), expected)) return row
    result = await host.execute(lookupArgs(host.cfg, row))
  } catch { return row }
  return recordAnswer(root, row, result, host, true)
}

/** Internal only, after project permission. Never limit by the latest assignment revision. */
export function boundClaims(root, subject) {
  if (realpathSync(root) !== root || restoreHold(root)) throw Error('Start history unavailable')
  return privateLaunchReceipts(root).filter(row => row.bound && same(row.binding.subject, subject))
}

// === 3. IDENTITY AND RESULTS ===
/** Preserve legacy keys. Only executor requests are case-normalized. */
function requestId(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value))
    throw Error('Invalid bound request')
  return value.toLowerCase()
}

/** Snapshot the server's own non-enumerable brief and wave approvals before awaiting I/O. */
function normalize(input) {
  const { binding, entry, summary, placement } = structuredClone(input)
  for (const key of ['approvalWave', 'approvalBrief']) {
    if (Object.hasOwn(input.entry, key)) entry[key] = input.entry[key]
  }
  for (const record of [binding, summary]) {
    record.request = requestId(record.request)
    if (record.retryOf !== undefined) record.retryOf = requestId(record.retryOf)
  }
  checkBinding(binding)
  return { binding, entry, summary, placement }
}

/** An interrupted restore must not let an absent claim appear new. */
function original(root, request) {
  if (restoreHold(root)) throw Error('Start history unavailable')
  const row = privateLaunchReceipt(root, request)
  if (row?.bound) checkBinding(row.binding)
  return row
}

/** Replaying a request can never consume the grant again. */
function replay(root, row, proposal, host) {
  if (!row.bound || row.digest !== proposal.digest) throw Error('Start request changed')
  return recoverBound(root, { subject: proposal.binding.subject, request: proposal.request }, host)
}

/** Persist an observed mark before consulting a separate, potentially offline evidence source. */
async function recordAnswer(root, row, result, host, lookup) {
  const answer = executorAnswer(row, result, lookup)
  if (!answer) return row
  const saved = observeBoundStart(root, row, answer)
  if (saved.state !== 'pending' || answer.phase !== 'accepted' || saved.observation?.mark !== answer.mark) return saved
  let evidence
  try { evidence = await host.evidence({ root, binding: structuredClone(row.binding), mark: answer.mark }) }
  catch { return saved }
  const execution = executionProof(row.binding, answer.mark, evidence)
  return execution ? observeBoundStart(root, row, { ...answer, execution }) : saved
}
