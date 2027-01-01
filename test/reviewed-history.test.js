// Inspect an original claim after the worker, host and plan have moved on.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { hash } from '../lib/roadmap-journal.js'
import { privateLaunchReceipt, startStatus } from '../lib/roadmap-launch-receipts.js'
import { workService } from '../lib/work-service.js'
import { readPlan } from '../lib/work-plan.js'
import { client } from './helpers/reviewed-http.js'
import { localHost, reviewedProject } from './helpers/reviewed-start.js'

test('one original start keeps its recorded approval and run without consulting the current worker', async t => {
  const p = await reviewedProject(t)
  const { post, target, url } = await client(t, p, localHost(p, 'lost'))
  const preview = await post('preview', target)
  assert.equal(preview.status, 200)
  const { request, digest, expires } = preview.body.summary
  const get = async path => {
    const response = await fetch(url + path, { headers: { 'X-Compose-Workspace-Id': target.workspace } })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return response.json()
  }
  const status = () => get('status?request=' + request)
  const pending = await post('start', { ...target, request, digest, expires })
  assert.equal(pending.body.state, 'pending')
  assert.equal((await status()).receipt.origin, undefined)
  const recovered = await post('recover', { workspace: target.workspace, request })
  assert.equal(recovered.body.state, 'accepted')
  assert.equal(recovered.body.origin, undefined)
  const saved = privateLaunchReceipt(p.root, request)
  const version = () => readPlan(p.root, p.plan.planId).version
  assert.equal(version(), 2)
  assert.equal(p.starts().length, 1)
  const calls = () => readFileSync(join(p.root, 'calls'), 'utf8')
  const before = calls()
  // The real worker has finished. This is a historical read after the reservation
  // disappears and a new HTTP service opens the same project without an executor.
  p.put('reservation.json', {})
  const restarted = await client(t, p)
  const response = await fetch(restarted.url + 'status?request=' + request, {
    headers: { 'X-Compose-Workspace-Id': target.workspace },
  })
  const result = await response.json()
  assert.equal(result.receipt.mark, recovered.body.mark)
  const { origin } = result.receipt
  assert.ok(origin, 'An accepted start must retain its original evidence')
  assert.deepEqual(origin, {
    planVersion: 1, workflowRevision: p.workflowRevision, run: 'real-test-run', step: 'prepare',
    admittedAt: saved.binding.admission.evaluatedAt,
    executorRef: hash(['executor', p.subject.workspace, p.subject.project, saved.binding.admission.machine]),
    attemptRef: hash(['attempt', p.subject, saved.binding.attempt]),
  })
  assert.doesNotMatch(JSON.stringify(origin), /local-provider|test-runner|compose-guide|allowEvent|locator|dispatchSha256|assignment|reservation/)
  assert.deepEqual(await status(), result)
  assert.deepEqual(workService(p.root, 'status', { launchRequest: request }), result)
  assert.equal(startStatus(p.root, 'another-workspace', request).receipt, null)
  assert.equal((await get('')).receipts.find(row => row.request === request).origin, undefined)
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({ ...p.authority, projects: {} })
  const unavailable = (await status()).receipt
  assert.equal(unavailable.state, 'accepted')
  assert.equal(unavailable.origin, undefined)
  assert.equal(calls(), before)
  assert.equal(version(), 2)
  assert.equal(p.starts().length, 1)
})
