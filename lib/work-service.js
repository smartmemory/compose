// Shared local service. Preparation never writes. Only typed submissions may
// reach the controller, and retries use the original key and immutable payload.
import { realpathSync } from 'node:fs'
import { startStatus } from './roadmap-launch-receipts.js'
import { randomUUID } from 'node:crypto'
import { commandKind, fingerprint } from './work-contracts.js'
import { previewLinks, commitLinks } from './work-link-service.js'
import { openLocalWork } from './work-control-host.js'
import { prepareExecution, submitPrepared } from './work-execution-service.js'

const fields=['work','folder','description','participant','criteria','input','request','acceptBy']

// Execution claims answer with a promise. Every transport awaits the result of each call.
export function workService(root,operation,input) {
  const work=openLocalWork(root)
  if (!work) throw Error('Work control disabled')
  if (operation==='prepare' && input?.mode==='execution') return prepareExecution(work,input)
  if (operation==='prepare') return input?.mode==='intake'?work.prepareIntake(input):prepare(work,input)
  if (operation==='status') {
    if (input?.launchRequest!==undefined) {
      only(input,['launchRequest'])
      return startStatus(realpathSync(root),work.workspace,input.launchRequest)
    }
    if (input?.query!==undefined) {
      only(input,['query'])
      return work.search(input.query)
    }
    only(input,['work','idempotencyKey'])
    if (!text(input.work) || (input.idempotencyKey!==undefined && !text(input.idempotencyKey))) throw Error('Invalid work lookup')
    return work.status(input.work,input.idempotencyKey)
  }
  if (operation!=='submit') throw Error('Unknown work operation')
  if (input?.relationship!==undefined) {
    only(input,['relationship'])
    return previewLinks(work,input.relationship)
  }
  only(input,['command','previewDigest','signature'])
  const {command,previewDigest}=input
  const kind=commandKind(command)
  if (kind==='execution') return submitPrepared(work,input)
  if (kind==='intake' && previewDigest!==fingerprint(command))
    throw Error('Intake draft changed. Prepare again.')
  if (input.signature!==undefined || ['accept','progress','block','submit'].includes(command.change.op))
    return work.relay(command,input.signature)
  if (command.change.op==='offer') {
    work.routeFor(command.change.participant)
    if (command.change.returnTo!==work.actor) throw Error('Wrong verification route')
    if (command.change.permission!=='review') throw Error('Only review offers enabled')
    const hit=work.status(command.context.subject.work,command.context.idempotencyKey)
    if (!hit.receipt && fingerprint({command,scope:work.scopeFor(command.change.input.locator)})!==previewDigest)
      throw Error('Draft changed. Prepare the review again.')
  }
  if (['preview','apply','reverse'].includes(command.change.op)) return commitLinks(work,command)
  return work.execute(command)
}

function prepare(work,input) {
  only(input,fields)
  if (!text(input.description)) throw Error('Description required')
  const {description,participant,criteria,acceptBy}=input
  const missing=['work','participant'].filter(k=>!text(input[k]))
  if (!Array.isArray(criteria) || !criteria.length || !criteria.every(text)) missing.push('criteria')
  const locator=typeof input.input==='string'?input.input:input.input?.locator
  if (!text(locator)) missing.push('input')
  const folder=work.scopeFor(input.folder??'.',true)
  const scope=locator?work.scopeFor(locator):folder
  if (folder.module && scope.module!==folder.module) throw Error('Folder and input module disagree')
  if (missing.length) return {description,scope,missing,command:null}
  const evidence=work.evidence(locator)
  if (typeof input.input==='object' && input.input.sha256!==evidence.sha256) throw Error('Evidence digest mismatch')
  const {workspace,project,policyRevision,maxMinutes,routeRevision}=work.routeFor(participant)
  const {view,version,request:filedRequest,intake}=work.status(input.work)
  if (view && view.state!=='retired') throw Error('Work already assigned. Read its status.')
  if (intake && scope.module!==intake.module) throw Error('Filed module mismatch')
  if (filedRequest && input.request!==undefined && input.request!==filedRequest) throw Error('Filed request mismatch')
  const request=view?.request??filedRequest??input.request??randomUUID()
  const command={
    context:{subject:{workspace,project,work:input.work},request,actor:work.actor,baseVersion:version,idempotencyKey:randomUUID()},
    attempt:{assignment:view?.attempt.assignment??randomUUID(),revision:(view?.attempt.revision??0)+1,attempt:randomUUID()},
    change:{op:'offer',permission:'review',plan:null,workflowRevision:'review-v1',policyRevision,routeRevision,
      participant,deliverable:description,criteria,input:evidence,returnTo:work.actor,
      acceptBy:acceptBy??new Date(Date.now()+Math.min(maxMinutes,15)*60000).toISOString()}
  }
  commandKind(command)
  const delta=Date.parse(command.change.acceptBy)-Date.now()
  if (!(delta>0 && delta<=maxMinutes*60000)) throw Error('Deadline outside policy')
  return {scope,command,missing:[],previewDigest:fingerprint({command,scope})}
}

function text(v) { return typeof v==='string' && v.trim().length>0 }
function only(input,keys) {
  if (!input || typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!keys.includes(k))) throw Error('Invalid work request fields')
}
