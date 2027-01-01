// Host adapter for approved plan revisions. The caller supplies an existing
// server proposal, never an executor, permission or reservation from a client.
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { fingerprint, digest } from './work-contracts.js'
import { acquireDirLockSync } from './dir-lock.js'
import { plansDir, linkReviewedStart } from './work-plan.js'
import { openLocalWork } from './work-control-host.js'
import { locked } from './roadmap-journal.js'
import { withRecordsReadLock, recordsDataDir } from './records.js'
import { executorInputsDigest, startBound, recoverBound } from './launch-executor.js'
import { executorIdentity } from './launch-executor-guard.js'
import { publicLaunch } from './launch-executor-proof.js'
import { checkBinding } from './replan-contract.js'
import { linkStatus } from './reviewed-job.js'
import { same } from './replan-record.js'
import { reviewedInputs } from './replan-service.js'
import { checkSeat, acceptedOutputs } from './reviewed-admission.js'

function currentSeat(host) {
  try {
    const file = host.seatFile, info = lstatSync(file)
    if (!info.isFile() || info.nlink!==1 || file!==realpathSync(file) || info.size>65536 ||
        info.uid!==process.getuid() || (info.mode & 0o077)) throw Error()
    return JSON.parse(readFileSync(file,'utf8'))
  } catch {
    throw Error('Current capacity reservation unavailable')
  }
}

function checked(root, proposal, host, grant, policy, log) {
  const {entry,summary,subject} = proposal
  const {assignment,...authority} = grant
  if (!entry.launchable || summary.workspace!==subject.workspace || summary.feature!==subject.project+':'+subject.work ||
      !same(grant.subject,subject) || summary.unit!==entry.id || entry.lane!==grant.lane || grant.brief.sha256!==summary.briefSha256 ||
      digest(readFileSync(join(host.cfg.unitsDir,entry.id,'brief.md')))!==summary.briefSha256)
    throw Error('Reviewed launch input changed')
  const {revisionEvent,target,requires,forecast} = reviewedInputs(root,grant,log)
  const prerequisites = acceptedOutputs(requires,policy)
  const {admission,estimate} = checkSeat(currentSeat(host),host,grant,entry)
  const {request,retryOf} = summary
  const wave = entry.kind==='wave' ? {wave:entry.wave.wave,step:entry.wave.step,run:host.run,approval:entry.approvalWave} : null
  const executorInputs = {locator:'executor/'+entry.id,sha256:executorInputsDigest(entry,host.cfg)}
  const binding = checkBinding({...authority,kind:'attempt-binding',request,...(retryOf && {retryOf}),
    revisionEvent,target,prerequisites,executorInputs,unit:entry.id,wave,admission})
  const placement = {assignment,forecast,estimate,engine:entry.engine}
  const approvalDigest = fingerprint({summary,binding,placement})
  return {summary:{...summary,digest:approvalDigest},entry,binding,
    placement:{...placement,approvalDigest},proposal}
}

export function reviewedPreview(root,proposal,host) {
  const {subject} = proposal
  executorIdentity(root,subject,host)
  const work = openLocalWork(root)
  if (!work) throw Error('Assigned work unavailable')
  return work.withBuildGrant(subject,(grant,p)=>checked(root,proposal,host,grant,p))
}

// New approvals serialize on the roadmap journal. Holds use the individual plan
// locks, so take the existing reviewed plans in a stable order before the work lock.
function withPlans(root,run) {
  const dir = plansDir(root), release = []
  if (realpathSync(dir)!==dir) throw Error('Plan directory changed')
  try {
    for (const name of readdirSync(dir).sort()) if (/^reviewed__[a-f0-9]{64}\.jsonl$/.test(name))
      release.push(acquireDirLockSync(join(dir,name+'.lock')))
    return run()
  } finally {
    for (const unlock of release.reverse()) unlock()
  }
}

function withHandoff(root,approved,host,claim) {
  return locked(root,log=>withPlans(root,()=>{
    const work = openLocalWork(root)
    if (!work) throw Error('Assigned work unavailable')
    return work.withBuildGrant(approved.binding.subject,(grant,p)=>{
      const run = ()=>{
        const unlock = acquireDirLockSync(host.seatFile+'.lock')
        try {
          const live = checked(root,approved.proposal,host,grant,p,log)
          if (!same(live.binding,approved.binding) || !same(live.placement,approved.placement) ||
              !same(live.summary,approved.summary) || !same(live.entry,approved.entry))
            throw Error('Start approval changed. Preview again.')
          return claim()
        } finally { unlock() }
      }
      return withRecordsReadLock(recordsDataDir({root}),run)
    })
  }))
}

function finish(root,row,reconcile=false) {
  if (!row) return null
  const result = publicLaunch(row)
  if (row.state==='accepted' && row.placement) {
    try { linkReviewedStart(root,row.request,{reconcile}) }
    catch { if (!reconcile) result.planLinkPending=true }
    if (reconcile) {
      const {planLinkPending,...outcome} = linkStatus(root,row)
      if (planLinkPending) result.planLinkPending=true
      Object.assign(result,outcome)
    }
  }
  return result
}

// The claim and executor spawn happen inside the synchronous locks. Recovery
// authenticates the original binding and may finish a link, never a new start.
export async function startReviewed(root,approved,host) {
  const row = await startBound(root,approved,{...host,
    withHandoff:claim=>withHandoff(root,approved,host,claim)})
  return finish(root,row)
}

export async function recoverReviewed(root,query,host) {
  return finish(root,await recoverBound(root,query,host),true)
}
