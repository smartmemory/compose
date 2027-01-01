// Connect the existing filed-work and roadmap clients to the same checked handoff.
// Only a configured host can provide the reservation, execution proof and runner.
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { checkUnitId } from '../lib/unit-record.js'
import { briefHeader } from '../lib/launch-scope.js'
import { roadmapScope } from '../lib/roadmap-host.js'
import { fingerprint, digest } from '../lib/work-contracts.js'
import { checkPrevious, retryFor } from '../lib/launch-executor-guard.js'
import { privateLaunchReceipt, privateLaunchReceipts } from '../lib/roadmap-launch-receipts.js'
import { reviewedPreview, recoverReviewed } from '../lib/reviewed-start.js'

export function reviewedHost(root,subject,ctx) {
  const host = ctx.reviewedHosts?.get(subject.project)
  const configured = roadmapScope(root,subject).replan?.start === true
  if (!host && !configured) return null
  if (!host || !configured) throw Error('Reviewed executor unavailable for this project')
  return {...host,cfg:ctx.cfg}
}

// Check the same queue records and human hold tables immediately before the
// handoff. File timestamps alone cannot prove the absence of a changed hold.
function inputs(cfg,id) {
  const read = (file, raw=false)=>{
    const info = lstatSync(file,{throwIfNoEntry:false})
    if (!info) return null
    if (!info.isFile() || realpathSync(file)!==file) throw Error('Work list unavailable')
    const bytes = readFileSync(file)
    return raw ? bytes : digest(bytes)
  }
  const unit = join(cfg.unitsDir,id)
  const lists = readdirSync(cfg.queuesDir).filter(name=>name.endsWith('.md') || name.endsWith('-units.json')).sort()
  const brief = join(unit,'brief.md')
  const bytes = read(brief,true)
  const name = bytes && briefHeader(bytes.toString('utf8')).wave
  const wave = name && checkUnitId(name).ok ? [read(join(cfg.claimsDir,name+'.json')),
    read(join(cfg.unitsDir,name,'wave.stratum.yaml'))] : []
  const extra = (cfg.sources?.extra ?? []).map(([lane,file])=>[lane,read(file)])
  return fingerprint({lists:lists.map(name=>[name,read(join(cfg.queuesDir,name))]),wave,extra,
    brief:bytes && digest(bytes),filed:read(join(unit,'filed.md')),
    jobs:readdirSync(unit).filter(n=>n.endsWith('.job.json')).sort()})
}

export function dispatchCheck(cfg,id) {
  if (!checkUnitId(id).ok) throw Error('Invalid launch target')
  // Unavailable inputs must block this reviewed start, without changing legacy admission.
  let baseline
  try { baseline = inputs(cfg,id) } catch { /* checked only for an enrolled project */ }
  return entry=>{
    if (!baseline || id!==entry.id || baseline!==inputs(cfg,id)) throw Error('Work list changed. Preview again.')
  }
}

export function prepareDispatch(root,ctx,proposal,verify) {
  const {summary,entry,sharedFile,words} = proposal
  const subject = summary.review?.subject
  if (!subject) return proposal
  const host = reviewedHost(root,subject,ctx)
  if (!host) return proposal
  // The filed wave preview resolves its unit from the queue. The subsequent
  // start has that exact unit and always takes the pre-read check.
  verify?.(entry)
  // Derive a retry solely from the original qualified history, including refusals
  // that deliberately do not appear on the list of running jobs.
  const claims = privateLaunchReceipts(root)
  const {prior,last} = retryFor(root,subject,claims,host)
  const checked = last ? {...summary,retryOf:last.request} : summary
  const prepared = reviewedPreview(root,{summary:checked,entry,subject},host)
  if (last) {
    checkPrevious(root,{...prepared.summary,binding:prepared.binding},claims,host)
    words.retry = {of:last.request,attempt:prior.length+1,at:last.at,
      end:last.state==='refused' ? 'refused' : 'cancelled',handedIn:false}
  }
  const authorize = current=>{
    if (!verify) throw Error('Launch target must be checked before starting')
    const held = sharedFile(current.claims)
    if (held) throw Error(held)
    if (host.authorize?.(current)!==true) return false
    verify(entry)
    return true
  }
  return {...proposal,summary:prepared.summary,words:{...words,capacity:prepared.placement.estimate},
    reviewed:{prepared,host:{...host,authorize}}}
}

export async function recoverDispatch(root,ctx,{workspace,request}) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(request))
    throw Error('Invalid reviewed request')
  const row = privateLaunchReceipt(root,request.toLowerCase())
  if (!row?.bound || !row.placement || row.workspace!==workspace) throw Error('No reviewed request here')
  const {subject} = row.binding
  const host = ctx.reviewedHosts?.get(subject.project)
  if (!host) throw Error('Check the original executor')
  const access = roadmapScope(root,subject)
  access.assertOwned(subject.work)
  return recoverReviewed(root,{request,subject},{...host,cfg:ctx.cfg})
}
