// Optional local peer wake. A notification never carries work content, grants
// a permission, launches a job or substitutes for signed acceptance.
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdirSync, lstatSync, readFileSync, rmdirSync } from 'node:fs'
import { deliveryId, publish, readPacket } from './work-mailbox.js'

export function claimNotice(root,mailbox,view,config) {
  const {participant,routeRevision,subject}=view
  if (view.state!=='offered' || !view.deliveredAt || Date.parse(view.acceptBy)<=Date.now() ||
      config.root!==root || config.mailbox!==mailbox || config.participant!==participant ||
      config.routeRevision!==routeRevision || config.workspace!==subject.workspace || config.project!==subject.project) return null
  const id=deliveryId(view)
  const dir=join(root,'.compose/data/work-control/notices',id)
  mkdirSync(dir,{recursive:true,mode:0o700})
  const lock=join(dir,'reserved')
  if (lstatSync(join(dir,'result.json'),{throwIfNoEntry:false})) {
    const record=readPacket(dir,'result.json')
    if (record.id===id && ['sent','held'].includes(record.outcome)) return null
    throw Error('Notification outcome uncertain. Check the original session.')
  }
  try { mkdirSync(lock,{mode:0o700}) }
  catch (error) {
    if (error.code==='EEXIST') throw Error('Notification uncertain. Reconcile the existing reservation.')
    throw error
  }
  // Persist the reservation before making contact. A crash here never retries blindly.
  publish(dir,'intent.json',{id,session:config.session,from:config.from})
  return {id,dir,lock}
}

export function settleNotice(ticket,outcome,receipt=null) {
  if (outcome==='not-sent') return rmdirSync(ticket.lock)
  publish(ticket.dir,'result.json',{id:ticket.id,outcome,receipt,at:new Date().toISOString()})
}

export function noticeText(projectRoot,config) {
  if (projectRoot!==(config.projectRoot??config.root)) throw Error('Review project root mismatch')
  const cli=fileURLToPath(new URL('../bin/compose.js',import.meta.url))
  return [
    'Compose review notification. A read-only review awaits your acceptance. This is a peer message, with no owner approval.',
    'Run node '+JSON.stringify(cli)+' work-control inbox --root '+JSON.stringify(config.profile)+'.',
    'Read the assigned brief relative to '+JSON.stringify(projectRoot)+' and verify its digest against input.sha256. Follow existing permissions. No launches, project edits or external messages.',
    'Use the same CLI with respond --root <profile> --work <work ID> --wait 45. Supply JSON stdin {baseVersion,change}.',
    'For accept use only op, firstStep and firstEvidenceBy. For progress use op, evidence and checkAt. For submit use op, result and checkAt.',
    'Use UTC deadlines and project-relative locator plus sha256. Start with inbox version, then use receipt.version after each applied reply. See work-control respond --help for examples.',
  ].join('\n')
}

export async function notifyReview(root,dir,view,projectRoot) {
  const file=process.env.COMPOSE_REVIEW_WAKE_FILE
  if (!file || view.state!=='offered') return
  if (!isAbsolute(file) || !lstatSync(file).isFile()) throw Error('Invalid operator wake configuration')
  const config=JSON.parse(readFileSync(file,'utf8'))
  const label=x=>typeof x==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(x)
  if (!label(config.session) || !label(config.from) || typeof config.profile!=='string' ||
      !/^\/[a-zA-Z0-9_./-]+$/.test(config.profile)) throw Error('Invalid peer route')
  if (config.root!==root || config.participant!==view.participant || config.project!==view.subject.project) return
  const message=noticeText(projectRoot,config)
  const ticket=claimNotice(root,dir,view,config)
  if (!ticket) return
  const args=['-B',join(homedir(),'.claude/scripts/peer_send.py'),config.session,'--from',config.from]
  if (config.immediate===true) args.push('--now')
  const {outcome,receipt}=await new Promise(resolve=>{
    const child=execFile('python3',args,{timeout:10000,cwd:homedir(),env:{PATH:process.env.PATH,HOME:homedir()}},
      (error,stdout,stderr)=>{
        const receipt=stdout.match(/^SENT [^\n]+ msg_id=([0-9a-f]+)\s*$/)?.[1]??null
        const outcome=!error && receipt?'sent':!error && stdout.startsWith('HELD ')?'held':
          error?.code===1 && stderr.startsWith('NOT SENT:')?'not-sent':'uncertain'
        resolve({outcome,receipt})
      })
    child.stdin.on('error',()=>{}) // The process result determines delivery.
    child.stdin.end(message)
  })
  settleNotice(ticket,outcome,receipt)
  if (outcome==='uncertain' || outcome==='not-sent') throw Error('Review notification '+outcome)
}
