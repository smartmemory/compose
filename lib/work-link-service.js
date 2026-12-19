// Resolve edits against the current journal. A private preview never implies
// permission to append a correction or a compensating event.
import { fingerprint } from './work-contracts.js'
import { relationshipsOf, verifyRelationshipReadBack } from './work-relationships.js'

export function linkHistory(events) {
  return {links:relationshipsOf(events),history:events
    .filter(e=>['apply','reverse'].includes(e.command.change.op))
    .map(({receipt,command,detail})=>({
      event:receipt.event,version:receipt.version,at:receipt.at,actor:receipt.actor,
      reason:detail.proposal.reason,edits:detail.proposal.edits,source:detail.proposal.source,
      ...(command.change.op==='reverse'?{reverses:command.change.event}:{})
    }))}
}

export function filingSource(filing) {
  return {locator:'work-intake:'+filing.context.subject.work,sha256:fingerprint(filing)}
}

export function previewLinks(work,input) {
  const {work:id,baseVersion,reason,edits,reverseEvent}=input??{}
  if (!id || typeof id!=='string' || !Number.isSafeInteger(baseVersion) ||
      typeof reason!=='string' || !reason.trim() ||
      Object.keys(input).some(k=>!['work','baseVersion','reason','edits','reverseEvent'].includes(k)) ||
      (edits===undefined)===(reverseEvent===undefined)) throw Error('Invalid relationship request')
  const state=work.status(id)
  if (!state.intake) throw Error('A filed work record is required')
  if (state.version!==baseVersion) throw Error('Stale work version')
  const subject=state.receipt.subject
  const proposal={source:state.filingSource,reason,
    edits:reverseEvent===undefined?edits:work.inverse(subject,reverseEvent)}
  const context={actor:work.actor,request:state.request,subject,baseVersion,
    idempotencyKey:'preview:'+fingerprint({subject,baseVersion,proposal,reverseEvent})}
  const {detail}=work.execute({context,change:{op:'preview',proposal}})
  if (detail.unresolved.length) return {detail,command:null}
  const change=reverseEvent===undefined?{op:'apply',previewDigest:detail.previewDigest}:
    {op:'reverse',event:reverseEvent,reason,previewDigest:detail.previewDigest}
  return {detail,command:{context:{...context,idempotencyKey:'links:'+fingerprint(change)},change}}
}

export function commitLinks(work,command) {
  const saved=work.execute(command)
  if (command.change.op==='preview') return saved
  return {...saved,readBack:verifyRelationshipReadBack(saved,work.links(command.context.subject))}
}
