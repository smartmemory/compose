import express from 'express'
import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import { attachLaunchScopeRoutes } from '../../server/launch-scope-routes.js'
import { capture } from '../../lib/roadmap-reader/snapshot.js'

export function reviewedHttp(p,host) {
  const app=express(), {root,cfg,entry}=p
  const workspace=p.w.name
  const queue='queues/'+entry.lane+'-units.json'
  const update=state=>p.put(queue,{units:{[entry.id]:{state,title:'Guide',roadmap_id:p.work,dispatched_at:null}}})
  update('ready')
  p.put('.compose/data/feature-events.jsonl','')
  copyFileSync(new URL('../fixtures/launch-fleet.py',import.meta.url),join(cfg.scriptsDir,'launch_gate.py'))
  const env={HOME:root,PATH:process.env.PATH,STRATUM_SESSION_SCRIPTS_DIR:cfg.scriptsDir}
  const setup={...cfg,sources:{queuesDir:cfg.queuesDir},claimsDir:join(root,'claims'),stratumRoot:join(root,'flows')}
  app.use(express.json(),(req,_res,next)=>{req.workspace={root,id:workspace};next()})
  attachLaunchScopeRoutes(app,{cfg:setup,env,log:()=>{},reviewedHosts:host?new Map([['app',host]]):undefined,
    guard:(req,res,next)=>req.get('X-Test-Caller')==='worker'?next():res.sendStatus(403)})
  const target={workspace,revision:capture(root).data.revision,feature:'app:'+p.work,unit:entry.id}
  return {app,target,update}
}

export async function client(t,p,host) {
  const {app,target,update}=reviewedHttp(p,host)
  const server=app.listen(0,'127.0.0.1')
  t.after(()=>server.close())
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port+'/api/roadmap/execution/'
  const post=async (path,body,actor='worker')=>{
    const answer=await fetch(url+path,{method:'POST',body:JSON.stringify(body),
      headers:{'content-type':'application/json','X-Compose-Workspace-Id':target.workspace,'X-Test-Caller':actor}})
    const text=await answer.text()
    return {status:answer.status,body:text.startsWith('{')?JSON.parse(text):text}
  }
  return {post,target,update,url,app}
}
