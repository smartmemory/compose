// Finding 1: a linked start is not a job end. Nothing here invents an end: no test writes final evidence.
import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewedProject } from './helpers/reviewed-start.js'
import { plan, startLinked, step } from './helpers/reviewed-execution.js'
import { applyChange } from '../lib/work-plan.js'

async function linked(t) {
  const p = await reviewedProject(t)
  await startLinked(p)
  return p
}

test('control: right after the link, with no item changed, the plan can be approved again and keeps the claim', async t => {
  const p = await linked(t), before = step(p).job
  p.review()
  assert.deepEqual(step(p).job, before)
  assert.equal(step(p).state, 'RUNNING')
  assert.equal(step(p).job.ended, undefined, 'a start proof is not an end')
})

test('control: a roadmap item marked complete does not by itself end its linked job', async t => {
  const p = await linked(t)
  p.feature(p.work, { status: 'COMPLETE' })
  assert.equal(step(p).state, 'RUNNING')
  assert.equal(step(p).job.ended, undefined)
})

test('control: the generic plan writer cannot end the job of an approved plan', async t => {
  const p = await linked(t), job = step(p).job
  const result = applyChange(p.root, { plan_id: p.plan.planId, base_version: plan(p).version, op: 'link_job', step: p.work,
    by: p.authority.actor, reason: 'Not executor evidence',
    end: { label: job.label, mark: job.mark, state: 'DONE', at: new Date().toISOString() } })
  assert.equal(result.status, 'refused', JSON.stringify(result))
  assert.match(result.reason, /Review the plan revision/)
})

for (const status of ['IN_PROGRESS', 'COMPLETE']) {
  test('the plan can still be approved after the running item moves to ' + status + ', keeping its claim', async t => {
    const p = await linked(t), before = step(p).job
    p.feature(p.work, { status })
    p.review()
    assert.deepEqual(step(p).job, before)
    assert.equal(step(p).state, 'RUNNING')
  })
}

test('adding a report to a running item preserves the verified worker and its approval record', async t => {
  const p = await linked(t), before = step(p).job
  p.put('docs/features/GUIDE-1/report.md', 'A new report, not a final executor result')
  p.feature(p.work, {status:'IN_PROGRESS'})
  p.review()
  assert.deepEqual(step(p).job,before)
  assert.equal(step(p).state,'RUNNING')
})

for (const file of ['design.md','plan.md','blueprint.md','feature.json']) {
  test('a changed ' + file + ' cannot replace the inputs of a running worker', async t => {
    const p = await linked(t), before=step(p).job, version=plan(p).version
    if (file==='feature.json') p.feature(p.work,{status:'IN_PROGRESS',description:'New requirements'})
    else p.put('docs/features/GUIDE-1/'+file,'A different requirement')
    assert.throws(()=>p.review(),/Protected work inputs changed/)
    assert.equal(plan(p).version,version)
    assert.deepEqual(step(p).job,before)
  })
}
