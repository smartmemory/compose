// Join the original reviewed inputs with current plan, claim and filing evidence.
// A plan decision is not an execution grant, even if its evidence still agrees.
import { fingerprint } from './work-contracts.js'
import { lastReview, prefixDigest, reviewPlanId, same, sameRunningInputs } from './replan-record.js'
import { stateKind } from './work-plan.js'
import { compareReplan, replanEvidence } from './replan-comparison.js'
import { identityKey as key } from './roadmap-reader/plan-projection.js'
import { memberFacts, placeItems } from './replan-source.js'

export function priorSide(record) {
  if (!record) return null
  const {pins,receipt,preview} = record.review
  const {target, owners, ...graph} = pins.graph.after
  const decisions = new Map(preview.items.map(row=>[key(row.work),row.decision]))
  const ref = {locator:receipt.event,sha256:fingerprint(receipt)}
  const items = pins.constraints.after.map(item => {
    // A release describes the transition, not another obligation on every later review.
    const row = {...item, releases:[]}
    if (row.work.project !== preview.scope.owner.project) return row
    if (decisions.get(key(row.work))==='keep' && row.decision) return row
    return {...row,decision:ref}
  })
  return {graph, owners, items, forecast:pins.forecast.after,target}
}

function lifted(records, step, previous) {
  if (!previous?.protections.includes('human-stop') || step?.held_from !== undefined) return []
  const release = records.findLast(row=>row.op==='release' && row.steps.includes(previous.work.work))
  if (!release || release.version<=lastReview(records).version) return []
  return [{protection:'human-stop',evidence:{locator:'plan/release/'+release.version,sha256:fingerprint(release)}}]
}

export function projectPreview(owner,target,source,plans,request,authority) {
  const {graph, owners, filings, at} = source
  const {records} = plans.get(owner.project)
  const planId = reviewPlanId(owner,target)
  const scope = {owner,target,planId,baseVersion:records.length,baseDigest:prefixDigest(planId,records),
    sourceRevision:graph.revision,...(request.proposal && {proposal:request.proposal,proposalRevision:request.proposalRevision})}
  const before = priorSide(lastReview(records))
  const earlier = new Map(before?.items.map(item=>[key(item.work),item]))
  const items = graph.records.map(({id})=>{
    const current = plans.get(id.project)
    const step = current.plan.steps.find(s=>s.step===id.work)
    const previous = earlier.get(key(id))
    return memberFacts(source,id,step,previous,lifted(current.records,step,previous))
  })
  const ownerVersions = owners.map(({project})=>[project, fingerprint(plans.get(project).records)])
  const forecast = {at, workers:source.workers ?? null, machine:source.machine ?? null,ownerVersions,authority}
  placeItems(source, items, forecast)
  const after = {graph, owners:source.inspected, target, items, forecast}
  const input = { scope, before, after, filings }
  return {preview:compareReplan(input), pins:replanEvidence(input)}
}

// A partial multi-project approval only covers the projects with matching current receipts.
export function pendingProjects(source,plans,approving) {
  return source.owners.filter(({project})=>{
    if (project===approving) return false
    const {records} = plans.get(project)
    const record = lastReview(records)
    const {authority} = plans.get(project)
    if (!record || record.version!==records.length || record.review.authority!==authority) return true
    const {preview} = record.review
    if (!same(preview.filings,source.filings)) return true
    const {scope} = preview
    const live = projectPreview(scope.owner,scope.target,source,plans,scope,authority)
    return live.preview.items.some(row=>row.work.project===project && row.decision!=='keep')
  }).map(({workspace,project})=>({workspace,project}))
}

// Each project owns only its local step links. External work is never made runnable by a local approval.
export function reviewedSteps(preview, pins, plan) {
  const {owner} = preview.scope
  const local = work => work.workspace===owner.workspace && work.project===owner.project
  const current = new Map(plan.steps.map(s=>[s.step,s]))
  const facts = new Map(pins.constraints.after.map(item=>[key(item.work),item]))
  const prior = new Map(pins.constraints.before?.map(item=>[key(item.work),item]))
  const selected = new Set(preview.items.map(row=>key(row.work)))
  if (pins.graph.after.problems.some(p=>p.path.some(id=>selected.has(key(id))))) throw Error('Resolve the roadmap dependencies first')
  const steps = []
  for (const delta of preview.items) {
    if (delta.membership==='unconfirmed') throw Error('Plan evidence unavailable')
    if (!local(delta.work)) continue
    const id = key(delta.work), priorStep = current.get(delta.work.work)
    if (delta.membership==='removed') {
      // A completed dependency can fall out of the walk when its consumer
      // finishes. It remains in the journal and the projected plan below.
      if (priorStep && stateKind(priorStep.state)==='done') continue
      if (delta.protections.length || priorStep?.job) throw Error('Cannot remove protected work')
      continue
    }
    const row = facts.get(id)
    if (!row) throw Error('Missing plan member')
    if (delta.protections.some(name=>['human-stop','release-hold'].includes(name) && !row.protections.includes(name)))
      throw Error('Release the recorded stop separately')
    const kind = priorStep && stateKind(priorStep.state)
    if (kind==='done' || kind==='running' || priorStep?.held_from!==undefined) {
      // A changed document is in the comparison and requires a fresh approval.
      // Never replace an already completed step with its reopened counterpart.
      if (kind==='done' && row.state!=='complete') throw Error('Protected work is already done')
      if (kind==='running' && !sameRunningInputs(prior.get(id)?.obligations,row.obligations)) throw Error('Protected work inputs changed')
      steps.push(priorStep)
      continue
    }
    const edges = pins.graph.after.edges.filter(edge=>edge.strength==='hard' && edge.disposition==='accepted' &&
      key(edge.consumer)===id && row.state!=='complete')
    const depends_on = edges.filter(e=>local(e.prerequisite)).map(e=>e.prerequisite.work).sort()
    const external = edges.some(e=>!local(e.prerequisite) && facts.get(key(e.prerequisite))?.state!=='complete')
    const next = { step:delta.work.work, depends_on, repo:owner.project, state:stateFor(delta,external,row.obligations.status) }
    if (priorStep?.job) next.job = priorStep.job
    steps.push(next)
  }
  // Keep the exact original step even on subsequent revisions, where the
  // removed member no longer appears on either side of the comparison.
  const kept = new Set(steps.map(s=>s.step))
  for (const step of plan.steps) if (!kept.has(step.step) && stateKind(step.state)==='done') steps.push(step)
  return steps
}

function stateFor(row,external,status) {
  if (row.after.state==='complete') return 'DONE'
  if (row.after.state==='running') return 'RUNNING'
  if (row.after.state==='held') {
    if (row.protections.includes('pending-result') && !row.protections.some(p=>p==='human-stop'||p==='release-hold'))
      return 'HELD Check the previous start'
    return 'HELD Check the recorded stop'
  }
  // Local prerequisites already control eligibility in the existing plan reader.
  // Give a reason for other blocks rather than a word old readers cannot interpret.
  if (external) return 'HELD Awaiting another project'
  if (row.after.state==='blocked' && !['PLANNED','IN_PROGRESS','PARTIAL'].includes(status))
    return 'HELD Check feature status'
  return 'READY'
}
