// A reviewed change uses the existing create/import step projection. Older readers can
// replay both forms, while new readers also check the independent approval evidence.
import { join } from 'node:path'
import { realpathSync } from 'node:fs'
import { roadmapScope } from './roadmap-host.js'
import { randomUUID } from 'node:crypto'
import { fingerprint, validReceipt } from './work-contracts.js'
import { checkApproval, checkPreview, checkRevision } from './replan-contract.js'

export const reviewPlanId = ({workspace,project}, target) =>
  'reviewed/' + fingerprint({owner:{workspace,project},target})
export const prefixDigest = (planId, records) => fingerprint({ planId, records })
export const same = (left, right) => fingerprint(left) === fingerprint(right)
export const lastReview = records => records.findLast(r => r.review)

// Only the current host can identify the reviewer. Checking an old receipt never grants a new action.
export function ownerAuthority(root, owner, access, previous) {
  const dir = join(root, access.records)
  if (realpathSync(dir) !== dir) throw Error('Project binding changed')
  // Older receipts identified the entire host file. Honor an exact match
  // without rewriting it. A new receipt always binds the current project.
  if (previous && previous===fingerprint({root,dir,owner,policy:access.policy})) return previous
  return fingerprint({root,dir,owner,policy:access.planPolicy ?? access.policy})
}

export function allowRelease(root, record, change) {
  const { owner } = record.review.command.scope
  const access = roadmapScope(root,owner)
  if (access.replan?.approve !== true || access.actor !== change.by ||
      ownerAuthority(root,owner,access,record.review.authority) !== record.review.authority)
    throw Error('Current project permission required to release the hold')
  for (const code of change.steps) access.assertOwned(code)
}

// A result never contributes to its own digest. Read the exact accepted prefix even on a later replay.
export function revisionAt(records, record) {
  const { preview, receipt, pendingOwners } = record.review
  return checkRevision({
    kind:'revision', scope:preview.scope, previewDigest:preview.digest, version:record.version,
    planDigest:prefixDigest(record.plan_id, records.slice(0, record.version)), receipt, pendingOwners,
  })
}

export function reviewedRecord({ command, preview, pins, steps, pendingOwners, actor, authority }) {
  const { request, scope, reason } = command
  const { planId, baseVersion } = scope
  const version = baseVersion + 1
  const ts = new Date().toISOString()
  const receipt = {
    subject:scope.target, request, idempotencyKey:request, operationDigest:fingerprint(command),
    actor, at:ts, version, event:'plan:' + randomUUID(), outcome:'applied', reason,
  }
  const body = {
    op:baseVersion ? 'import' : 'create', plan_id:planId, base_version:baseVersion, version,
    ts, by:actor, reason, steps, summary:'Reviewed ' + steps.length + ' items for ' + scope.target.work,
    effect:{steps:steps.length}, review:{ command, preview, pins, receipt, pendingOwners, authority },
  }
  return { ...body, reviewHash:fingerprint(body) }
}

// Check both the immutable body and the joins between its independently validated records.
export function verifyReview(record, records, index) {
  const { reviewHash, ...body } = record
  if (reviewHash !== fingerprint(body)) throw Error('Plan review evidence changed')
  const { command, preview, receipt, pins } = record.review
  const { scope, request, reason } = checkApproval(command)
  const { digest, ...facts } = checkPreview(preview)
  if (!validReceipt(receipt) || digest !== fingerprint(facts) || digest !== command.previewDigest ||
      !same(scope, preview.scope) || scope.planId !== record.plan_id || scope.baseVersion !== index ||
      scope.planId !== reviewPlanId(scope.owner, scope.target) ||
      scope.baseDigest !== prefixDigest(scope.planId, records.slice(0, index)) ||
      receipt.operationDigest !== fingerprint(command) || receipt.actor !== record.by ||
      receipt.request !== request || receipt.idempotencyKey !== request ||
      receipt.reason !== reason || record.reason !== reason || !same(receipt.subject, scope.target) ||
      receipt.at !== record.ts || receipt.version !== record.version ||
      record.op !== (index ? 'import' : 'create')) throw Error('Inconsistent plan review')
  for (const name of ['graph','constraints','forecast'])
    if (fingerprint(pins[name]) !== preview[name].sha256) throw Error('Plan evidence changed: ' + name)
  revisionAt(records, record)
}

// Keep the exact reviewed inputs while a worker is running. Status and its
// report describe progress. A changed requirement or source document does not.
// Older reviews have only the full file stamp, so require identical source there.
export function sameRunningInputs(before, after) {
  if (!before) return false
  const input = ({status, files, inputDigest, ...rest})=>{
    const {'report.md': report, 'feature.json': record, ...docs} = files
    return {...rest, docs, record:before.inputDigest ? inputDigest : record}
  }
  return same(input(before),input(after))
}
