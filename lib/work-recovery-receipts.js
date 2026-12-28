// A trusted local executor writes consecutively numbered, immutable outcomes.
// Never follow a caller-provided locator or use telemetry, a PID or a label as proof.
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { digest, fingerprint } from './work-contracts.js'
import { markOk } from './work-plan-job.js'

function scope({ subject, request, attempt, participant, plan, planHash }) {
  return { subject, request, attempt, participant, plan, planHash }
}

export function executorReceiptDir(view) {
  return join('.compose', 'data', 'work-executor-receipts', fingerprint(scope(view)))
}

export function executorEvidence(root, view) {
  return latestReceipt(root, view)?.proof ?? null
}

// Read the complete attempt so a regression or second start cannot be hidden by a newer file.
export function latestReceipt(root, view) {
  const dir = executorReceiptDir(view)
  let path = root
  for (const part of dir.split('/')) {
    path = join(path, part)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) {
      if (view.executorProof) throw Error('Missing executor receipts')
      return null
    }
    if (!stat.isDirectory()) throw Error('Invalid executor receipt directory')
  }
  const files = readdirSync(path)
  let latest = null
  for (let sequence = 1; sequence <= files.length; sequence++) {
    const locator = join(dir, sequence + '.json')
    const file = join(root, locator)
    if (!lstatSync(file).isFile()) throw Error('Expected regular executor receipt')
    const raw = readFileSync(file)
    const proof = { locator, sha256: digest(raw) }
    const row = JSON.parse(raw)
    checkReceipt(row, sequence, view, latest)
    if (view.executorProof?.locator === locator && !isDeepStrictEqual(view.executorProof, proof))
      throw Error('Executor receipt was changed')
    latest = { ...row, proof }
  }
  if (view.executorSequence && (latest?.sequence ?? 0) < view.executorSequence)
    throw Error('Missing executor outcomes')
  return latest
}

function checkReceipt(row, sequence, view, previous) {
  const { outcome, jobMark } = row
  if (!isDeepStrictEqual(scope(row), scope(view)) || row.sequence !== sequence)
    throw Error('Executor receipt scope or sequence mismatch')
  if (!['active', 'refused', 'returned', 'cancelled', 'unknown'].includes(outcome))
    throw Error('Invalid executor outcome')
  if (jobMark !== null && !markOk(jobMark)) throw Error('Invalid executor mark')
  if (['active', 'returned'].includes(outcome) && !jobMark) throw Error('Missing launch mark')
  if (outcome === 'refused' && jobMark) throw Error('Refusal contradicts launch')
  if (previous && previous.outcome !== 'active' && previous.outcome !== 'unknown')
    throw Error('Conflicting terminal executor outcomes')
  if (previous?.jobMark && previous.jobMark !== jobMark) throw Error('Different executor mark')
}
