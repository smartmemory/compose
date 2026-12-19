// Local CLI for the same controller used by agents and Monitor.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { workService } from './work-service.js'
import { openLocalWork } from './work-control-host.js'
import { wakeWork } from './work-handoff.js'
import { reviewClient } from './work-reviewer.js'
import { buildWorkScope, resolveWorkScope } from './work-scope.js'

export async function workControlCli(args) {
  const [operation,flag,path,...rest]=args
  if (operation==='respond' && flag==='--help') {
    console.log(`compose work-control respond --root PROFILE --work ID [--wait SECONDS]
Read inbox first. Send one JSON object on stdin. Replace the version, timestamp and file digest.
{"baseVersion":2,"change":{"op":"accept","firstStep":"Read the brief","firstEvidenceBy":"UTC_TIMESTAMP"}}
{"baseVersion":3,"change":{"op":"progress","evidence":{"locator":"progress.md","sha256":"FILE_DIGEST"},"checkAt":"UTC_TIMESTAMP"}}
{"baseVersion":4,"change":{"op":"submit","result":{"locator":"review.md","sha256":"FILE_DIGEST"},"checkAt":"UTC_TIMESTAMP"}}
{"baseVersion":3,"change":{"op":"block","reason":"Missing evidence","resumeWhen":"worker:evidence","checkAt":"UTC_TIMESTAMP"}}
Use the applied receipt.version for the next response. If queued, check inbox for the reference before retrying.`)
    return
  }
  if (!operation || operation==='--help') {
    console.log('compose work-control <prepare|submit|status|list|pending|tick|inbox|respond|apply|adopt|observe|links|inverse|scope> --root DIR')
    console.log('respond also accepts --work ID and --wait SECONDS (0 to 300). Read the current version with inbox first.')
    return
  }
  if (flag!=='--root'||!path||(operation!=='respond' && rest.length)) throw Error('Specify --root DIR')
  const input=()=>JSON.parse(readFileSync(0,'utf8'))
  if (operation==='inbox') return reviewClient(resolve(path))
  if (operation==='respond') {
    const options={}
    for (let i=0;i<rest.length;i+=2) {
      const flag=rest[i], value=rest[i+1]
      if (flag==='--work' && value && !options.work) options.work=value
      else if (flag==='--wait' && options.wait===undefined && /^\d+$/.test(value) && Number(value)<=300)
        options.wait=Number(value)
      else throw Error('Expected --work ID or --wait SECONDS (0 to 300)')
    }
    return reviewClient(resolve(path),input(),options)
  }
  if (operation==='scope') return resolveWorkScope(buildWorkScope(resolve(path)),input())
  if (['prepare','submit','status'].includes(operation)) return workService(path,operation,input())
  const work=openLocalWork(path)
  if (!work) throw Error('Work control is not configured')
  switch(operation) {
    case 'list': return work.list()
    case 'pending': return work.pending()
    case 'tick': {
      const controller=openLocalWork(path,{system:true})
      if (!work.mayWake()) throw Error('Controller or requester role required')
      return wakeWork(controller)
    }
    case 'apply': return workService(path,'submit',{command:input()})
    case 'adopt': return work.adopt(input())
    case 'observe': return work.observations(input())
    case 'links': return work.links(input())
    case 'inverse': {
      const {subject,event}=input()
      return work.inverse(subject,event)
    }
    default: throw Error('Unknown work-control command')
  }
}
