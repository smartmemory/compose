// Finding 2: one item's start must not cancel the permission of an independent item in the same plan.
import test from 'node:test'
import assert from 'node:assert/strict'
import { localHost, reviewedProject } from './helpers/reviewed-start.js'
import { applyChange } from '../lib/work-plan.js'
import { permit, plan, preview, startLinked, step } from './helpers/reviewed-execution.js'
import { startReviewed } from '../lib/reviewed-start.js'
import { reviewedInputs } from '../lib/replan-service.js'

test('control: the second item can be previewed and started on its own permission when it goes first', async t => {
  const p = await reviewedProject(t, {parallel:true}), side = await permit(p, 'SIDE-1', 'unit-side')
  const host = localHost(side)
  const started = await startReviewed(p.root, preview(side, host), host)
  assert.equal(started.state, 'accepted', JSON.stringify(started))
  assert.equal(step(p, 'SIDE-1').job.mark, started.mark)
})

test('the second item keeps its permission after the first item is started and linked', async t => {
  const p = await reviewedProject(t, {parallel:true}), side = await permit(p, 'SIDE-1', 'unit-side')
  assert.ok(preview(side, localHost(side)).summary.digest, 'fixture: the second item is startable before the first start')
  await startLinked(p)
  assert.equal(plan(p).version, 2)
  assert.equal(plan(p).log.at(-1).op, 'link_job')
  assert.equal(step(p, 'SIDE-1').job, undefined)
  const host = localHost(side)
  const started = await startReviewed(p.root, preview(side, host), host)
  assert.equal(started.state, 'accepted', JSON.stringify(started))
  assert.equal(p.starts().length, 2)
})

test('the project-side check also accepts the second item after only a link line was added', async t => {
  const p = await reviewedProject(t, {parallel:true}), side = await permit(p, 'SIDE-1', 'unit-side')
  p.asWorker()
  // Captured before the first start, so the assignment check is not in the way of this one.
  const grant = p.asWorker().withBuildGrant(side.subject, value => value)
  assert.ok(reviewedInputs(p.root, grant).revisionEvent, 'fixture: accepted before the first start')
  await startLinked(p)
  assert.equal(reviewedInputs(p.root, grant).revisionEvent, p.revision.receipt.event)
})

test('independent progress can precede a separate assignment on the same reviewed version', async t => {
  const p = await reviewedProject(t, {parallel:true})
  await startLinked(p)
  p.feature(p.work,{status:'IN_PROGRESS'})
  const side = await permit(p,'SIDE-1','unit-side')
  const host = localHost(side)
  assert.equal((await startReviewed(p.root,preview(side,host),host)).state,'accepted')
  assert.equal(p.starts().length,2)
})

test('a new plan review or a hold and release still invalidate earlier permissions', async t => {
  for (const revise of [false,true]) await t.test(revise ? 'review' : 'hold', async t => {
    const p = await reviewedProject(t, {parallel:true}), side = await permit(p, 'SIDE-1','unit-side')
    await startLinked(p)
    if (revise) p.review()
    else for (const op of ['hold','release']) {
      const result = applyChange(p.root,{op,plan_id:p.plan.planId,base_version:plan(p).version,
        by:p.authority.actor,steps:[side.work],reason:'Separate owner decision'})
      assert.equal(result.status,'accepted',result.reason)
    }
    assert.throws(()=>preview(side,localHost(side)),/stale|ineligible/i)
    assert.equal(p.starts().length,1)
  })
})
