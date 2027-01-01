// Check the approved prefix against the current plan under the host's normal
// locks. A different item's verified launch is not a change to this permission.
import { readPlanRecords, loadWorkPlanConfig, foldRecords, planView } from './work-plan.js'
import { withProjectStops } from './replan-holds.js'
import { prefixDigest } from './replan-record.js'
import { reviewedJob } from './reviewed-job.js'
import { matchingEvent, reviewedResult } from './reviewed-result.js'

function needs(steps, child, parent) {
  const seen = new Set([child])
  for (const name of seen) {
    if (name === parent) return true
    for (const id of steps.get(name)?.depends_on ?? []) seen.add(id)
  }
  return false
}

// Every later line must be an actual existing job link for independent work.
// A new import, hold, release or changed history always needs a fresh check.
export function independentProgress(root, records, base, step) {
  if (records.length === base) return true
  const review = records[base - 1]
  if (!review?.review || !step) return false
  const steps = new Map(review.steps.map(item => [item.step, item]))
  if (!steps.has(step)) return false
  const planHash = prefixDigest(review.plan_id, records.slice(0,base))
  const linked = new Map()
  for (const event of records.slice(base)) {
    if (event.op==='link_job' && event.end && linked.has(event.step)) {
      const row = linked.get(event.step)
      const result = row && reviewedResult(root,row)
      if (!result || !matchingEvent(event,result.req)) return false
      linked.set(event.step,null)
      continue
    }
    const request = /^Verified start ([a-f0-9-]+)$/.exec(event.reason)?.[1]
    if (event.op !== 'link_job' || !event.job || !request || !steps.has(event.step) ||
        linked.has(event.step) || needs(steps,step,event.step) || needs(steps,event.step,step)) return false
    const { req, binding, row } = reviewedJob(root,request)
    if (binding.revisionEvent !== review.review.receipt.event || binding.planHash !== planHash ||
        binding.plan.base_version !== base || !matchingEvent(event,req)) return false
    linked.set(event.step,row)
  }
  return true
}

// Return only the exact original hash, never a newer version's approval.
export function eligiblePlanDigest(root, plan) {
  if (!plan) return null
  const {planId, base_version:base, step} = plan
  const records = readPlanRecords(root,planId)
  if (!Number.isSafeInteger(base) || base < 1 || base > records.length) return null
  const {state_aliases:aliases} = loadWorkPlanConfig(root)
  const folded = foldRecords(records,planId,aliases)
  const view = planView(withProjectStops(root,folded,records,aliases),records,aliases)
  if (!view.ready.includes(step) || !independentProgress(root,records,base,step)) return null
  return prefixDigest(planId,records.slice(0,base))
}
