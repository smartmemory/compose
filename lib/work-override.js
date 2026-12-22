// COMP-WORK-CONTROL-1 1.2. The workspace owner's override of a tool refusal on their own work.
// A person approves one exact clearance through the existing Touch ID signer. The signature is
// checked against the root-owned enrolled key only: no environment, policy or option names a key.
import { randomBytes } from 'node:crypto'
import { parseAllowedSigners, verifySshsig } from '@smartmemory/stratum/dist/guard/sshsig.js'
import { custodySign, enrolledPublicKey } from './guard-custody.js'
import { fingerprint } from './work-contracts.js'

const NAMESPACE = 'compose-work-override'
const VALID_MS = 5 * 60_000

/** The exact text a person approves and the signature covers. ASCII only, so a terminal shows all of it. */
export function clearanceStatement({ context, change }, targets = {}) {
  const { refusalEvent, reason, override } = change.action
  const text = JSON.stringify({ approve: 'Clear a tool refusal of my own work', ...pick(context.subject),
    refusalEvent, attempt: change.attempt.attempt, step: change.step,
    commits: Object.fromEntries(Object.entries(targets).sort(([a], [b]) => a < b ? -1 : 1)),
    reason, by: context.actor, approvedAt: override.approvedAt, nonce: override.nonce }, null, 2)
  return text.replace(/[^\n\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n'
}

const pick = ({ workspace, project, work }) => ({ workspace, project, work })

/** Print the clearance, ask the signer once, and return the command to submit. Writes nothing. */
export async function approveClearance(work, command) {
  enrolledPublicKey()
  const { action, attempt } = command.change
  const request = work.status(command.context.subject.work).executions
    .find(r => r.issuedAttempt && fingerprint(r.issuedAttempt) === fingerprint(attempt))
  if (!request) throw Error('Clearance names no issued attempt')
  const override = { nonce: randomBytes(16).toString('hex'), approvedAt: new Date().toISOString() }
  const approved = { ...command, change: { ...command.change, action: { ...action, override } } }
  const text = clearanceStatement(approved, request.entry.change.action.targets)
  process.stderr.write('You are about to approve exactly this. The prompt itself only says sudo.\n' + text)
  const signed = await custodySign({ bytes: Buffer.from(text), namespace: NAMESPACE })
  if (!signed.ok) throw Error('Override not approved: ' + signed.message + ' (' + signed.hint + ')')
  override.signature = signed.armored
  return approved
}

/** At submit: a current, unused approval signed by the enrolled key. Returns that key for the record. */
export function verifyOverride(command, targets, events, now) {
  const { nonce, approvedAt } = command.change.action.override
  const signer = enrolledPublicKey()
  checkOverrideSignature(command, targets, signer)
  const age = Date.parse(now) - Date.parse(approvedAt)
  if (!(age >= 0 && age <= VALID_MS)) throw Error('Override approval expired or not yet valid')
  if (events.some(e => e.command?.change?.action?.override?.nonce === nonce)) throw Error('Override approval already used')
  return signer
}

/** Also run on replay, with the key the row recorded, so an old proof outlives a key change. */
export function checkOverrideSignature(command, targets, signer) {
  try {
    const [{ publicKey }] = parseAllowedSigners('owner ' + signer)
    verifySshsig(Buffer.from(clearanceStatement(command, targets)), command.change.action.override.signature, NAMESPACE, [publicKey])
  } catch (cause) { throw Error('Override signature refused: ' + cause.message, { cause }) }
}
