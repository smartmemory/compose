// CLI-only reviewer adapter. The worker uses its own private profile directory.
// The signing key never enters the Compose workspace, MCP inputs or the mailbox.
import { createPrivateKey, sign } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { readdirSync } from 'node:fs'
import { commandKind, fingerprint } from './work-contracts.js'
import { mailbox, readPacket, publish, deliveryId, packets } from './work-mailbox.js'

function readInbox(profile,includeClosed=false) {
  const {mailbox:dir,participant,routeRevision,workspace,project}=profile
  mailbox(dir)
  const latest=new Map()
  for (const name of readdirSync(dir)) {
    const match=name.match(/^offer-([a-f0-9]{64})-([1-9][0-9]*)\.json$/)
    if (!match || latest.get(match[1])?.version>=Number(match[2])) continue
    const item=readPacket(dir,name)
    if (item.version!==Number(match[2]) || item.delivery!==match[1] || deliveryId(item)!==match[1] ||
        item.subject.workspace!==workspace || item.subject.project!==project ||
        item.participant!==participant || item.routeRevision!==routeRevision || !item.deliveredAt)
      throw Error('Wrong review delivery or route')
    latest.set(item.delivery,item)
  }
  if (includeClosed) return [...latest.values()]
  return [...latest.values()].filter(item=>['offered','accepted','active','held'].includes(item.state) &&
    (item.state!=='offered'||Date.parse(item.acceptBy)>Date.now()))
}

const reference=key=>'rcpt-'+Buffer.from(key,'hex').toString('base64url').slice(0,10)

export async function reviewClient(root,reply,{work,wait=0}={}) {
  const profile=readPacket(root,'reviewer.json')
  const items=readInbox(profile)
  const dir=profile.mailbox
  if (reply===undefined) return {
    items,
    receipts:packets(dir,'receipt').map(key=>({...readPacket(dir,'receipt-'+key+'.json'),reference:reference(key)})),
    rejected:packets(dir,'rejected').map(key=>readPacket(dir,'rejected-'+key+'.json')),
  }
  const {change,command:provided}=reply
  if ((change===undefined)===(provided===undefined) ||
      Object.keys(reply).some(k=>!['delivery','baseVersion','change','command'].includes(k))) throw Error('Choose a change or adapter command')
  if (work && reply.delivery!==undefined) throw Error('Choose work ID or delivery')
  const matches=items.filter(v=>work?v.subject.work===work:v.delivery===reply.delivery)
  if (matches.length!==1) throw Error('Review attempt unavailable or ambiguous')
  const [item]=matches
  const {delivery}=item
  const {subject,participant:actor,request,attempt,version:baseVersion}=item
  if (!provided && reply.baseVersion!==baseVersion) throw Error('Review version changed. Read the inbox again.')
  const context={subject,actor,request,baseVersion}
  const command=provided??{context:{...context,idempotencyKey:'review:'+fingerprint({context,attempt,change})},attempt,change}
  commandKind(command)
  const {idempotencyKey,...scope}=command.context
  if (!['accept','progress','block','submit'].includes(command.change.op) ||
      fingerprint(scope)!==fingerprint(context) || fingerprint(attempt)!==fingerprint(command.attempt))
    throw Error('Reviewer command does not match delivery')
  const keyPair=createPrivateKey(readPacket(root,'reviewer.pem',true))
  if (keyPair.asymmetricKeyType!=='ed25519') throw Error('Expected Ed25519 signing key')
  const signature=sign(null,Buffer.from('compose-review-v1:'+fingerprint(command)),keyPair).toString('base64')
  const envelope={command,signature}
  const key=fingerprint(envelope)
  publish(dir,'reply-'+key+'.json',envelope)
  const pending={key,idempotencyKey,delivery,reference:reference(key),expectedVersion:baseVersion+1}
  const end=Date.now()+wait*1000
  do {
    const receipt=optional(dir,'receipt-'+key+'.json')
    if (receipt) {
      if (receipt.operationDigest!==fingerprint(command) || receipt.version!==baseVersion+1 ||
          receipt.idempotencyKey!==idempotencyKey || fingerprint(receipt.subject)!==fingerprint(subject))
        throw Error('Receipt mismatch. Check work_status with the original key.')
      const updated=readInbox(profile,true).find(entry=>entry.delivery===delivery && entry.version>=receipt.version)
      if (updated || Date.now()>=end) return {...pending,state:'applied',receipt,item:updated??null}
    }
    const rejected=optional(dir,'rejected-'+key+'.json')
    if (rejected) return {...pending,state:'rejected',reason:rejected.reason}
    if (Date.now()>=end) break
    await sleep(Math.min(120,end-Date.now()))
  } while (true)
  return {...pending,state:'queued',nextAction:'Check inbox for this reference before sending another reply.'}
}

function optional(dir,name) {
  try {return readPacket(dir,name)}
  catch (error) {if (error.code!=='ENOENT') throw error}
}
