// Read the host's declared hard links and immutable records. The only inputs supplied
// by the client are the target and (optionally) which saved proposal to compare.
import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import { checkedPlan } from './roadmap-reader/plan-contract.js'
import { completed, identityKey as key, planSelection } from './roadmap-reader/plan-projection.js'
import { packWaves } from './roadmap-reader/pack-waves.js'
import { fingerprint } from './work-contracts.js'
import { liveReceipts } from './roadmap-dispatch.js'
import { privateLaunchReceipts, restoreHold } from './roadmap-launch-receipts.js'
import { readProposal } from './planning-proposals.js'
import { qualified } from './roadmap-execution.js'
import { planHoldFacts, projectStops } from './replan-holds.js'
import { same } from './replan-record.js'
import { linkStatus } from './reviewed-job.js'
import { originalClaim } from './reviewed-result.js'

const local = work => qualified(work.project,work.work)

// Return the bounded connected input. Other roadmap changes do not rewrite an unrelated decision.
export function selectedSource(root, catalog, target, requested, log) {
  const {workspace} = target
  const rows = new Map(catalog.features.map(row => [row.id, row]))
  if (!rows.has(local(target))) throw Error('Plan target unavailable')
  const selected = planSelection([local(target)],id => rows.get(id)?.depends_on, id => rows.has(id) && completed(rows.get(id)))
  const features = [...selected].sort().map(id => rows.get(id)).filter(Boolean)
  const proposal = savedSource(root,target,requested,log)
  const sources = features.map(row => [row.id,row.files,row.depends_on])
  const revision = fingerprint({workspace,target,sources,proposal:proposal.filings,config:catalog.config})
  const projection = features.map(row => ({...row,source:'Feature record',
    depends_on:completed(row) ? [] : row.depends_on,uncertain:!!row.invalidRecord || !!row.linkFaults?.length}))
  const graph = checkedPlan({revision,workspaces:[{id:workspace,sourceRevision:revision,links:[],rows:projection}]})
  const byId = new Map(features.map(row=>[row.id,row]))
  const projects = [...new Set(features.map(row=>row.project))].sort()
  const owners = projects.map(project=>({workspace,project,complete:true}))
  const dates = features.map(row=>statSync(catalog.locations.get(row.id).file).mtimeMs)
  const at = new Date(Math.max(...dates)).toISOString()
  const receipts = privateLaunchReceipts(root)
  const claims = activeClaims(root,workspace,features,catalog.features,receipts)
  const refusals = new Map(receipts.filter(r=>r.workspace===workspace && r.state==='refused').map(r=>[r.request,r]))
  const stops = projectStops(root)
  // readPortfolio has fully read every declared project. Record the scope
  // actually inspected separately from the owners needed in this revision.
  const inspected = catalog.portfolio.projects.map(({id})=>({workspace,project:id,complete:true}))
  return {graph,owners,inspected,byId,at,claims,refusals,stops,locations:catalog.locations,events:log.events,...proposal}
}

function savedSource(root,target,request,log) {
  const {proposal,proposalRevision} = request
  if (!proposal && !proposalRevision) return {filings:[],outputs:[]}
  const saved = readProposal(root,proposal,{})
  if (saved.aside || saved.current !== proposalRevision || !same(saved.selected.content.target,target))
    throw Error('Saved proposal changed. Review the current revision.')
  const events = log.events.filter(row=>row.operation==='file-proposal' && row.workspace===target.workspace &&
    row.source.proposal===proposal && row.source.revision===proposalRevision)
  if (!events.length || events[0].source.projects.some(id=>!events.some(row=>row.project===id)))
    throw Error('Finish filing the remaining projects before approving this revision.')
  const {outputs, workers, machine} = saved.selected.content
  const filings = events.map(row=>({locator:'filing/'+row.sequence, sha256:row.checksum}))
  return {filings, outputs, workers, machine}
}

// Prior executor evidence is advisory for the comparison. Absence never grants a start.
function activeClaims(root,workspace,features,all,receipts) {
  if (restoreHold(root)) throw Error('Check the original launch history before reviewing this plan.')
  const claims = new Map(), plans = new Map()
  for (const row of liveReceipts(receipts)) {
    if (row.workspace !== workspace) continue
    const subject = row.binding?.subject ?? row.review?.subject
    const matches = features.filter(f=>subject ? key(subject)===key({workspace,project:f.project,work:f.code})
      : f.id===row.feature || f.code===row.feature)
    if (!subject && matches.length && all.filter(f=>f.code===row.feature).length>1)
      throw Error('Check which project owns the unresolved start for ' + row.feature)
    for (const match of matches) {
      if (!claims.has(match.id)) claims.set(match.id,[])
      // Observations may arrive between the approval and a terminal refusal.
      // Pin the original claim, not its transient lookup state.
      const status = linkStatus(root,row,plans)
      claims.get(match.id).push({request:row.request, state:row.state, proof:originalClaim(row,row.state),
        ...(row.placement && row.state==='accepted' && {pendingProof:originalClaim(row,'pending')}),
        ...(row.mark && {mark:row.mark}), ...(status.jobResult?.recorded && {result:status.jobResult}),
        ...(row.placement && row.state==='accepted' && {linked:status.planLinkPending===false}),
        ...(status.jobResultUnavailable && {unavailable:true})})
    }
  }
  for (const group of claims.values()) group.sort((a,b)=>a.request.localeCompare(b.request))
  return claims
}

// Use the same dependency order, priority and resource keys as Parallel paths.
export function placeItems(source, members, forecast) {
  const { byId } = source
  const ids = new Map(members.map(item=>[local(item.work),item]))
  const open = new Map([...ids].filter(([,item])=>item.state==='placed'))
  const columns = [], placed = new Set()
  while (open.size) {
    const layer = [...open.keys()].map(id=>byId.get(id)).filter(row =>
      row.depends_on.every(id=>placed.has(id) || ids.get(id)?.state==='complete'))
    if (!layer.length) break
    for (const row of layer) { placed.add(row.id); open.delete(row.id) }
    columns.push(layer)
  }
  for (const member of open.values()) member.state = 'blocked'
  const width = Math.min(forecast.workers ?? members.length,forecast.machine ?? members.length)
  const waves = packWaves({columns},width, row=>({row,constraints:[],entries:[]}))
  for (const wave of waves) for (const item of wave.items) ids.get(item.row.id).wave=wave.number
}

const digest = value => createHash('sha256').update(value).digest('hex')
const paused = record => ['BLOCKED','PARKED','DEFERRED'].includes(record.status)

// A status edit outside Compose is not a release. Follow this feature's checked
// journal back to the exact stopped record, including intervening ordinary edits.
function roadmapReleases(source, work, row, previous, protections) {
  if (!previous) return []
  const missing = previous.protections.filter(p=>['human-stop','release-hold'].includes(p) && !protections.includes(p))
  if (!missing.length) return []
  const prior = previous.obligations.files['feature.json']
  let expected = row.files['feature.json']
  const found = new Map()
  for (let i=source.events.length-1;i>=0 && expected!==prior;i--) {
    const event = source.events[i]
    if (event.workspace!==work.workspace || event.project!==work.project) continue
    const change = event.changes?.find(c=>c.code===work.work) ?? (event.code===work.work ? event : null)
    if (!change) continue
    if (!change.before || !change.after || digest(change.after)!==expected) return []
    const old = JSON.parse(change.before), next = JSON.parse(change.after)
    const cleared = protection=>protection==='human-stop' ? paused(old) && !paused(next)
      : old.planningFactors?.release==='hold' && next.planningFactors?.release!=='hold'
    for (const protection of missing) if (cleared(protection) && !found.has(protection))
      found.set(protection,{protection,evidence:{locator:'roadmap/'+event.sequence,sha256:event.checksum}})
    expected = digest(change.before)
  }
  return expected===prior ? [...found.values()] : []
}

// Only a recorded refusal of every outstanding request clears a wait.
// Use the immutable claim under the result to rule out a changed request.
function refusalEvidence(source,previous) {
  if (!previous?.protections.includes('pending-result') || !previous.claims?.length) return null
  const rows=[]
  for (const claim of previous.claims) {
    const row=source.refusals.get(claim.request)
    if (!row || claim.state!=='pending') return null
    if (originalClaim(row,'pending')!==claim.proof) return null
    rows.push(row)
  }
  return {locator:'plan/refused/'+rows[0].request,sha256:fingerprint(rows)}
}

function retainedStops(source,work,row,previous,manual,protections) {
  const releases=roadmapReleases(source,work,row,previous,protections)
  const prior=previous?.protections ?? []
  const clear=protection=>releases.some(r=>r.protection===protection)
  if (prior.includes('human-stop') && !protections.includes('human-stop')) {
    const needRoadmap=!previous.stops?.length || paused(previous.obligations)
    if (needRoadmap && !clear('human-stop') || previous.stops?.length && !manual.release) {
      protections.push('human-stop')
      return releases.filter(r=>r.protection!=='human-stop')
    }
    if (!clear('human-stop')) releases.push({protection:'human-stop',evidence:manual.release})
  }
  if (prior.includes('release-hold') && !protections.includes('release-hold') && !clear('release-hold'))
    protections.push('release-hold')
  return releases
}

export function memberFacts(source, work, step, previous, manual) {
  const decision = previous?.decision
  const row = source.byId.get(local(work))
  const stop = planHoldFacts(source.stops,work,previous,manual)
  const held = stop.refs.length || step?.held_from !== undefined || paused(row)
  const claims = source.claims.get(row.id) ?? []
  const job = step?.job
  const finished = claims.length===1 && claims[0].mark===job?.mark && job?.ended &&
    claims[0].result?.recorded && claims[0].result.outcome===job.outcome && claims[0].result.at===job.ended_at
  const unresolved = claims.some(r=>r.state==='pending' || !r.mark || r.mark!==job?.mark || r.unavailable ||
    r.linked===false || r.linked && job?.ended && !finished) ||
    !!job?.ended && !finished && !claims.length ||
    finished && (job.outcome==='cancelled' && !claims[0].result.retired ||
      job.outcome==='failed' || job.outcome!=='succeeded' && completed(row))
  const running = job && !job.ended
  const protections = [
    ...(held ? ['human-stop'] : []),
    ...(row.planningFactors?.release === 'hold' ? ['release-hold'] : []),
    ...(unresolved ? ['pending-result'] : []),
  ]
  const releases = retainedStops(source,work,row,previous,stop,protections)
  // An accepted result can release only the wait for the same original
  // claim. A new review never substitutes for an end or a human release.
  const matched = claims.length===1 && previous?.claims?.length===1 &&
    previous.claims[0].request===claims[0].request && claims[0].linked && job?.mark===claims[0].mark &&
    previous.claims[0].proof===(previous.claims[0].state==='pending'?claims[0].pendingProof:claims[0].proof) &&
    (!previous.claims[0].mark || previous.claims[0].mark===job.mark)
  const proof = matched && {locator:'plan/job/'+claims[0].request,sha256:fingerprint({job,claims})}
  if (proof && finished && previous.protections.includes('live-claim'))
    releases.push({protection:'live-claim',evidence:proof})
  if (!unresolved && previous?.protections.includes('pending-result')) {
    const evidence = refusalEvidence(source,previous) || proof
    if (evidence) releases.push({protection:'pending-result',evidence})
    else if (!running) protections.push('pending-result')
  }
  const state = running ? 'running' : unresolved ? 'held' : completed(row) ? 'complete' : protections.length ? 'held'
    : row.status==='PLANNED' || row.status==='IN_PROGRESS' || row.status==='PARTIAL' ? 'placed' : 'blocked'
  const relevant = output=>key(output.consumer)===key(work) || key(output.producer)===key(work)
  const evidence = [{locator:'feature/'+row.id,sha256:row.files['feature.json']}]
  const obligations = { status:row.status, files:row.files, inputDigest:source.locations.get(row.id).inputDigest,
    requirements:row.build_requirements, commitment:row.commitment }
  return { work, state, wave:null, protections, evidence, obligations, outputs:source.outputs.filter(relevant),
    ...(decision && {decision}), ...(claims.length && {claims}), ...(releases.length && {releases}),
    ...(stop.refs.length && {stops:stop.refs}), ...(step?.job && {inputs:step.job}) }
}
