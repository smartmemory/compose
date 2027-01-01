// A disposable executor publishes the numbered receipt consumed by the real host.
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { executorReceiptDir } from '../../lib/work-recovery-receipts.js'
import { privateLaunchReceipt, startStatus } from '../../lib/roadmap-launch-receipts.js'
import { recoverReviewed } from '../../lib/reviewed-start.js'

export function evidence(p,state='succeeded',request=p.summary.request) {
  const row = privateLaunchReceipt(p.root,request)
  const {subject,participant,plan,planHash,attempt} = row.binding
  const view = {...row.placement.assignment,subject,participant,plan,planHash}
  const dir = join(p.root,executorReceiptDir(view))
  mkdirSync(dir,{recursive:true})
  const file = join(dir,'1.json')
  const at = new Date().toISOString()
  const result = {at,state,execution:row.execution,attempt}
  const write = (different={})=>writeFileSync(file,JSON.stringify({...view,sequence:1,
    jobMark:row.mark,outcome:state==='cancelled'?'cancelled':'returned',result,...different}),{flag:'wx'})
  const read = ()=>startStatus(p.root,p.w.name,row.request).receipt
  const recover = (host)=>recoverReviewed(p.root,{request:row.request,subject},host)
  return {row,view,file,write,result,read,recover}
}
