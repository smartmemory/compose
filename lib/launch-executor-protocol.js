// Read the temporary v1 launcher's wire format. Exit success includes unresolved requests.
// Interpret only one complete response with a matching scope and input identity.

// === 1. IMPORTS ===
import { join } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { digest } from './work-contracts.js'
import { validMark } from './launch-executor-proof.js'

// === 2. REQUESTS ===
/** Match Python json.dumps(inputs, sort_keys=True), including spaces and escaped UTF-16 units. */
export function executorInputsDigest(entry, cfg) {
  const folder = join(cfg.unitsDir, entry.id)
  const fields = {
    brief: join(folder, 'brief.md'), effort: entry.effort ?? null, engine: entry.engine, label: entry.label,
    model: entry.model, report: join(folder, 'report.md'), session: entry.lane, work_kind: entry.workKind,
  }
  const json = '{' + Object.entries(fields).map(([key, value]) =>
    JSON.stringify(key) + ': ' + JSON.stringify(value)).join(', ') + '}'
  return digest(json.replace(/[\x7f-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')))
}

/** Probe the configured executable, never a capability cached from some other host. */
export async function requireExecutor({ cfg, execute }, wave) {
  const result = await execute([cfg.python, join(cfg.scriptsDir, 'detach_job.py'), 'capabilities', '--json'])
  const body = document(result)
  const fields = [wave ? 'request_id_wave' : 'request_id_unit', 'request_lookup', 'expected_brief_sha256', 'mark']
  if (result?.code !== 0 || body?.version !== 1 || fields.some(key => body.capabilities?.[key] !== true))
    throw Error('Executor cannot confirm support for bound launches')
}

/** No launch command can be constructed from the lookup path. */
export function lookupArgs({ python, scriptsDir, cwd }, { request, workspace }) {
  return [python, join(scriptsDir, 'detach_job.py'), 'request', 'show',
    '--request-id', request, '--request-workspace', workspace, '--cwd', cwd, '--json']
}

// === 3. ANSWERS ===
/** Return only the facts a matching response proves. All other answers leave the claim held. */
export function executorAnswer(row, result, lookup) {
  const body = document(result)
  if (!matches(row, body)) return null
  const duplicate = body.status === 'duplicate'
  const original = duplicate ? body.original : body
  if (duplicate && (!matches(row, original) || body.started !== false || original.state !== original.status ||
      !same(body.job, original.job) || body.held !== original.held || body.reason !== original.reason)) return null
  const { status: phase, started, held, job, reason } = original
  if (!['accepted', 'dispatched', 'refused'].includes(phase) || held !== (phase === 'dispatched') ||
      started !== (phase !== 'refused') || result.code !== (phase === 'refused' && !duplicate && !lookup ? 1 : 0)) return null
  if (phase === 'refused' ? typeof reason !== 'string' || !reason.trim() : reason != null) return null
  if (!(job === null && phase === 'refused') && (job?.label !== row.label || !validMark(row.label, job?.mark))) return null
  const mark = job?.mark ?? null
  if (row.observation && row.observation.mark !== mark) return null
  return { phase, mark }
}

/** Reject an interrupted, partial or multi-document reply even if it contains a valid-looking job. */
function document(result) {
  if (result?.signal || typeof result?.stdout !== 'string') return null
  try { return JSON.parse(result.stdout) } catch { return null }
}

/** Check the nested request and any repeated legacy fields returned on a successful start. */
function matches(row, body) {
  const { binding, executor, request, workspace } = row
  const id = body?.request
  return id?.request_id === request && id.request_workspace === workspace && id.canonical_cwd === executor.root &&
    body.unit === binding.unit && body.wave === (binding.wave?.wave ?? null) && body.step === (binding.wave?.step ?? null) &&
    body.brief_sha256 === binding.brief.sha256 && body.inputs_sha256 === binding.executorInputs.sha256 &&
    (body.request_id === undefined || body.request_id === request) &&
    (body.request_workspace === undefined || body.request_workspace === workspace) &&
    (body.label === undefined || body.label === (body.job?.label ?? null)) &&
    (body.mark === undefined || body.mark === (body.job?.mark ?? null)) &&
    (body.session === undefined || body.session === row.lane)
}
