// Each pass reconstructs the outstanding deliveries from the work journal.
// Keep callbacks independent so a broken recipient cannot block another.
import { commandKind, fingerprint } from './work-contracts.js'
import { notifyReview } from './work-review-notice.js'
import { recoverDue } from './work-recovery.js'
import { recoverExecution } from './work-execution-recovery.js'
import { mailbox, readPacket, publish, packets, deliveryId } from './work-mailbox.js'

function snapshot(view) {
  const {subject,attempt,request,participant,routeRevision,policyRevision,title,criteria,
    input,acceptBy,state,checkAt,nextAction,version,deliveredAt}=view
  return {delivery:deliveryId(view),subject,attempt,request,participant,routeRevision,policyRevision,
    title,criteria,input,acceptBy,state,checkAt,nextAction,version,deliveredAt}
}

function deliver(work,dir,view) {
  if (view.state!=='offered' || view.deliveredAt || Date.parse(view.acceptBy)<=Date.now()) return
  const {subject,attempt,request,version:baseVersion}=view
  const delivery=deliveryId(view)
  work.evidenceForDelivery(view)
  // Stage the original brief privately. It is actionable only after the
  // delivery receipt and the corresponding versioned inbox entry are durable.
  const {version,checkAt,nextAction,...packet}=snapshot(view)
  publish(dir,'dispatch-'+delivery+'.json',packet)
  const context={subject,actor:work.actor,request,baseVersion,idempotencyKey:'delivery:'+delivery}
  work.execute({context,attempt,change:{op:'delivered',transportReceipt:delivery}})
}

function receive(work,dir,participant,key,recorded) {
  const envelope=readPacket(dir,'reply-'+key+'.json')
  if (fingerprint(envelope)!==key) throw Error('Review packet digest mismatch')
  const {command,signature}=envelope
  commandKind(command)
  if (command.context.actor!==participant) throw Error('Wrong review mailbox')
  const prior=recorded.get(fingerprint(command))
  if (prior) {
    publish(dir,'receipt-'+key+'.json',prior)
    return
  }
  let receipt
  try {({receipt}=work.relay(command,signature))}
  catch (error) {
    // Only a decision on a verified, irreversibly stale operation is final.
    // A transient storage failure leaves its original signed reply pending.
    if (!['Stale work version','Wrong request or attempt','Expired or unavailable offer',
          'Idempotency key conflict'].includes(error.message)) throw error
    publish(dir,'rejected-'+key+'.json',{key,idempotencyKey:command.context.idempotencyKey,reason:'Reply no longer valid. Refresh the inbox for the latest attempt.'})
    return
  }
  publish(dir,'receipt-'+key+'.json',receipt)
  return receipt
}

export async function wakeWork(work) {
  const errors=[],received=[]
  const routes=new Map()
  const recorded=work.reviewReceipts()
  const attempt=fn=>{try {fn()} catch (error) {errors.push(error)}}
  const configured=work.reviewRoutes()
  const counts=new Map()
  for (const [,path] of configured) counts.set(path,(counts.get(path)??0)+1)
  for (const [participant,path] of configured) attempt(()=>{
    if (counts.get(path)>1) throw Error('Duplicate review mailbox')
    const dir=mailbox(path)
    routes.set(participant,dir)
    for (const key of packets(dir,'reply')) {
      attempt(()=>{
        const receipt=receive(work,dir,participant,key,recorded)
        if (receipt) received.push(receipt)
      })
    }
  })
  let results=[]
  try {results=await recoverDue(work)}
  catch(error) {errors.push(error);results=error.results??[]}
  // Execution recovery fails on its own and never holds back a review delivery below.
  try {if (work.executionWork) errors.push(...(await recoverExecution(work)).errors.map(m=>Error('Execution check failed: '+m)))}
  catch(error) {errors.push(error)}
  if (routes.size) {
    for (const view of work.pending()) {
      const dir=routes.get(view.participant)
      if (dir && view.permission==='review') attempt(()=>deliver(work,dir,view))
    }
    for (const view of work.reviewAttempts()) {
      const dir=routes.get(view.participant)
      if (!dir || !view.deliveredAt || !work.currentReviewRoute(view)) continue
      try {
        const packet=snapshot(view)
        publish(dir,'offer-'+packet.delivery+'-'+view.version+'.json',packet)
        await notifyReview(work.root,dir,view,work.projectRoot)
      } catch (error) {errors.push(error)}
    }
  }
  if (errors.length) throw Object.assign(new AggregateError(errors,'Work handoff checks failed: '+
    errors.map(e=>e.message).join(', ')),{results,received})
  return {results,received}
}
