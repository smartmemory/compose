// Opt-in local Monitor reader. The controller wakes independently of GET traffic.
import { requireSensitiveToken } from './security.js'
import { workService } from '../lib/work-service.js'
import { openLocalWork } from '../lib/work-control-host.js'
import { wakeWork } from '../lib/work-handoff.js'
import { utcDay } from '../lib/work-handoff-comparison.js'
import { executionStatus } from '../lib/work-execution-service.js'
import { getTargetRoot, getStartupRoot } from './project-root.js'

// Work control that was never switched on is an answer, not a failed request.
const OFF={configured:false,reason:'Work control is off in this project.'}

export function attachWorkControlRoutes(app,{remote=false,root,intervalMs=30000}={}) {
  if (remote) {
    for (const path of ['/api/work-control','/api/work-control/comparison'])
      app.get(path,(_req,res)=>res.json({...OFF,reason:'Work control is only shown on the computer where Compose runs.'}))
    return ()=>{}
  }
  const startup=root??getStartupRoot()
  let busy=false, lastError=null
  app.post('/api/work-control/editor',requireSensitiveToken,(req,res)=>{
    res.set('Cache-Control','no-store')
    if ((root??getTargetRoot())!==startup) return res.status(409).json({error:'Open the workspace directly to edit links'})
    try {
      const options=openLocalWork(startup)?.editorOptions()
      if (!options || req.body?.workspace!==options.workspace)
        return res.status(409).json({error:'Workspace changed. Refresh before editing.'})
      res.json(options)
    } catch (error) {
      if (/role required|Unknown actor/.test(error.message)) return res.status(403).json({error:'Link role required'})
      res.status(503).json({error:'Relationship editor unavailable'})
    }
  })
  for (const operation of ['prepare','submit','status']) {
    app.post('/api/work-control/'+operation,requireSensitiveToken,async (req,res)=>{
      res.set('Cache-Control','no-store')
      const target=root??getTargetRoot()
      if (target!==startup && operation==='submit')
        return res.status(409).json({error:'Open the project as the monitored workspace before submitting'})
      try {
        res.json(await workService(target,operation,req.body))
      } catch (error) {
        const status=executionStatus(error)
        // Uncertain: a submit may have been written although no receipt came back. Look the
        // original key up before a retry. A plain refusal is never marked this way.
        const uncertain=operation==='submit' && !status ? {uncertain:true} : {}
        if (/^Unconfirmed write/.test(error.message)) return res.status(503).json({error:error.message,uncertain:true})
        if (status) return res.status(status).json({error:error.message})
        if (error.code || /corrupt/i.test(error.message))
          return res.status(503).json({error:'Work store or evidence unavailable',...uncertain})
        const conflict=/changed|stale|conflict|already|mismatch|version|expire/i.test(error.message)
        const denied=/unauthorized|wrong actor|role required|permission|controller/i.test(error.message)
        res.status(denied?403:conflict?409:400).json({error:error.message})
      }
    })
  }
  app.get('/api/work-control',(req,res)=>{
    res.set('Cache-Control','no-store')
    try {
      const work=openLocalWork(root??getTargetRoot(),{system:true})
      if (!work) return res.json(OFF)
      if (req.workspace && req.workspace.id!==work.workspace) return res.status(409).json({error:'Workspace changed'})
      const snapshot=work.monitoring()
      const items=snapshot.items.map(monitorView)
      const records=snapshot.records.map(({work,features,state})=>({work,features,state}))
      const monitored=Boolean(intervalMs && startup===(root??getTargetRoot()))
      const editor=startup===(root??getTargetRoot()) && work.canEdit()
      res.json({asOf:new Date().toISOString(),monitored,editor,workspace:work.workspace,project:work.project,roadmapProject:work.roadmapProject,records,
        mayRequest:startup===(root??getTargetRoot()) && work.mayRequest(),
        canFile:startup===(root??getTargetRoot()) && work.canFile(),
        checkFailed:monitored && Boolean(lastError),items})
    } catch (error) {
      res.status(503).json({error:'Work control unavailable'})
    }
  })
  app.get('/api/work-control/comparison',(req,res)=>{
    res.set('Cache-Control','no-store')
    const {from,through,...other}=req.query
    if (Object.keys(other).length || !(utcDay(from)<=utcDay(through)))
      return res.status(400).json({error:'Choose a valid date range'})
    try {
      const work=openLocalWork(root??getTargetRoot(),{system:true})
      if (!work) return res.json(OFF)
      if (req.workspace && req.workspace.id!==work.workspace) return res.status(409).json({error:'Workspace changed'})
      res.json({asOf:new Date().toISOString(),workspace:work.workspace,...work.handoffComparison({from,through})})
    } catch (error) {
      console.warn('[work-control] comparison failed:',error.message)
      res.status(503).json({error:'Work control unavailable'})
    }
  })
  if (!intervalMs) return ()=>{}
  async function wake() {
    if (busy) return
    busy=true
    try {
      const work=openLocalWork(root??getStartupRoot(),{system:true})
      if (work) await wakeWork(work)
      lastError=null
    } catch (err) {
      if (err.message!==lastError) console.warn('[work-control] check failed:',err.message)
      lastError=err.message
    } finally { busy=false }
  }
  void wake()
  const timer=setInterval(wake,intervalMs)
  timer.unref()
  return ()=>clearInterval(timer)
}

function monitorView({subject,attempt,version,title,state,participant,permission,responsible,nextAction,checkAt,
  deliveredAt,lastProgress,jobMark,reason,asOf,history,executionHolds}) {
  // Never forward control reasons, issuer sessions or the original execution records.
  const {humanStops,toolRefusals,unconfirmed}=executionHolds ?? {}
  return {subject,attempt,version,title,state,participant,permission,responsible,nextAction,checkAt,
    deliveredAt,lastProgress,jobMark,reason,asOf,history,
    ...(executionHolds && {executionHolds:{humanStops,toolRefusals,unconfirmed}})}
}
