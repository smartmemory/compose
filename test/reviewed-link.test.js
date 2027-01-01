// Finding 5: a verified start whose plan link is missing must be shown, and must stay repairable after a released hold.
import test from 'node:test'
import assert from 'node:assert/strict'
import { linkSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { localHost, reviewedProject } from './helpers/reviewed-start.js'
import { client } from './helpers/reviewed-http.js'
import { plan, preview, step } from './helpers/reviewed-execution.js'
import { startBound } from '../lib/launch-executor.js'
import { recoverReviewed, startReviewed } from '../lib/reviewed-start.js'
import { applyChange, planFile } from '../lib/work-plan.js'
import { privateLaunchReceipt } from '../lib/roadmap-launch-receipts.js'

async function status(p, routes) {
  const answer = await fetch(routes.url + 'status?request=' + p.summary.request,
    { headers: { 'X-Compose-Workspace-Id': p.w.name, 'X-Test-Caller': 'worker' } })
  return { status: answer.status, body: await answer.json() }
}

/** startBound is the first line of startReviewed. Stopping after it leaves what a death before the link leaves. */
async function acceptedButUnlinked(t) {
  const p = await reviewedProject(t), host = localHost(p)
  const row = await startBound(p.root, preview(p, host), host)
  assert.equal(row.state, 'accepted', JSON.stringify(row))
  assert.equal(privateLaunchReceipt(p.root, p.summary.request).state, 'accepted')
  assert.equal(step(p).job, undefined, 'fixture: the plan link is missing')
  return { p, host }
}

test('control: recovery writes the missing link of an accepted start', async t => {
  const { p, host } = await acceptedButUnlinked(t)
  const found = await recoverReviewed(p.root, { request: p.summary.request, subject: p.subject }, host)
  assert.equal(step(p).job.mark, found.mark)
  assert.equal(step(p).state, 'RUNNING')
  assert.equal(p.starts().length, 1)
})

test('control: a link that fails during start is said in the direct answer', async t => {
  const p = await reviewedProject(t), host = localHost(p)
  const file = planFile(p.root, p.plan.planId), second = join(p.root, 'second-name')
  const { evidence } = host
  host.evidence = async args => { linkSync(file, second); return evidence(args) } // the writer refuses a file with two names
  const started = await startReviewed(p.root, preview(p, host), host)
  unlinkSync(second)
  assert.equal(started.planLinkPending, true, JSON.stringify(started))
})

test('the status reader says that the plan link of an accepted start is missing', async t => {
  const { p, host } = await acceptedButUnlinked(t)
  const routes = await client(t, p, host)
  const seen = await status(p, routes)
  assert.equal(seen.status, 200, JSON.stringify(seen.body))
  assert.equal(seen.body.receipt.planLinkPending, true)
  assert.equal(step(p).job, undefined, 'reading a status never writes a link')
  const hold = op => applyChange(p.root, { plan_id:p.plan.planId, base_version:plan(p).version, op,
    by:p.authority.actor, reason:'Wait for owner', steps:[p.work] })
  const reconnect = () => recoverReviewed(p.root, {request:p.summary.request, subject:p.subject}, host)
  assert.equal(hold('hold').status, 'accepted')
  assert.equal((await reconnect()).planLinkPending, true)
  assert.equal(step(p).job, undefined)
  assert.equal(hold('release').status, 'accepted')
  assert.equal((await reconnect()).mark, seen.body.receipt.mark)
  assert.equal((await status(p, routes)).body.receipt.planLinkPending, false)
  assert.equal((await reconnect()).mark, step(p).job.mark)
  assert.equal(plan(p).log.filter(x=>x.op==='link_job').length, 1)
  assert.equal(p.starts().length, 1)
})

async function lostThenHeld(t, hold) {
  const p = await reviewedProject(t), host = localHost(p, 'lost')
  const started = await startReviewed(p.root, preview(p, host), host)
  assert.equal(started.state, 'pending', JSON.stringify(started))
  const change = op => {
    const result = applyChange(p.root, { plan_id: p.plan.planId, base_version: plan(p).version, op,
      by: p.authority.actor, reason: 'Separate owner decision', steps: [p.work] })
    assert.equal(result.status, 'accepted', result.reason)
  }
  if (hold) {
    const before = step(p)
    change('hold'); change('release')
    assert.deepEqual(step(p), before, 'fixture: after the release the step is as it was before the hold')
  }
  const recover = () => recoverReviewed(p.root, { request: p.summary.request, subject: p.subject }, host)
  return { p, recover }
}

test('control: a late answer without any hold is linked by recovery', async t => {
  const { p, recover } = await lostThenHeld(t, false)
  const found = await recover()
  assert.equal(found.state, 'accepted')
  assert.equal(found.planLinkPending, undefined)
  assert.equal(step(p).job.mark, found.mark)
})

test('after a hold is released and the step is unchanged, recovery links the verified worker', async t => {
  const { p, recover } = await lostThenHeld(t, true)
  const found = await recover()
  assert.equal(p.starts().length, 1)
  assert.equal(step(p).job?.mark, found.mark, 'the worker was verified but its step reads ' + step(p).state)
})
