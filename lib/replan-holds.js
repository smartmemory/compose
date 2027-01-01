// Project-wide stops come from the original plan's hold and release events.
// Never infer ownership from free-form step labels in an unrelated legacy plan.
import {lstatSync, realpathSync, readdirSync} from 'node:fs'
import {join} from 'node:path'
import {fingerprint} from './work-contracts.js'
import {lastReview} from './replan-record.js'
import {foldRecords, plansDir, readPlanRecords, stateKind} from './work-plan.js'

const key = ({workspace,project,work}) => JSON.stringify([workspace,project,work])
const recordKey = (work,ref) => key(work)+':'+ref.sha256

export function projectStops(root) {
  const active = new Map(), released = new Map()
  const dir=plansDir(root)
  if (lstatSync(dir,{throwIfNoEntry:false})) {
    if (realpathSync(dir)!==dir) throw Error('Plan directory changed')
    for (const file of readdirSync(dir).sort()) {
      if (!/^reviewed__[0-9a-f]{64}\.jsonl$/.test(file)) continue
      const path=join(dir,file), stat=lstatSync(path)
      if (!stat.size || !stat.isFile() || stat.nlink!==1 || realpathSync(path)!==path)
        throw Error('Plan history unreadable')
      const planId=file.slice(0,-6).replace('__','/')
      const records=readPlanRecords(root,planId)
      foldRecords(records,planId)
      const owner=lastReview(records)?.review.command.scope.owner
      if (!owner) throw Error('Missing plan approval history')
      indexEvents(records,owner,active,released)
    }
  }
  return {
    current: work=>active.get(key(work)) ?? [],
    releases: (work,refs)=>refs.map(ref=>released.get(recordKey(work,ref))),
  }
}

function indexEvents(records,owner,active,released) {
  const held=new Map()
  for (const event of records) {
    if (event.op!=='hold' && event.op!=='release') continue
    const ref={locator:'plan/'+event.op+'/'+event.plan_id+'/'+event.version,sha256:fingerprint(event)}
    for (const work of event.steps) {
      if (event.op==='hold') held.set(work,ref)
      else if (held.has(work)) {
        released.set(recordKey({...owner,work},held.get(work)),ref)
        held.delete(work)
      }
    }
  }
  for (const [work,ref] of held) {
    const id=key({...owner,work})
    if (!active.has(id)) active.set(id,[])
    active.get(id).push(ref)
  }
}

// Project other plans' stops into a current read, never into the saved log.
// The original plan is the only place where a person can lift its hold.
export function withProjectStops(root,plan,records,aliases) {
  const owner=lastReview(records)?.review.command.scope.owner
  if (!owner) return plan
  const stops=projectStops(root)
  const steps=plan.steps.map(step=>{
    if (!['ready','waiting'].includes(stateKind(step.state,aliases))) return step
    if (!stops.current({...owner,work:step.step}).length) return step
    return {...step,state:'HELD Stopped in another plan for this project'}
  })
  return {...plan,steps}
}

// A missing journal or a different release is never evidence of clearance.
// A release receipt goes into the next comparison once, not every later one.
export function planHoldFacts(stops,work,previous,legacy) {
  const refs=stops.current(work)
  const prior=previous?.stops ?? []
  if (!prior.length) return {refs}
  if (prior.some(r=>typeof r==='string')) return {refs,release:legacy[0]?.evidence}
  const releases=stops.releases(work,prior)
  const missing=prior.filter((r,i)=>!releases[i] && !refs.some(active=>active.sha256===r.sha256))
  if (refs.length || missing.length) return {refs:[...refs,...missing]}
  return {refs,release:releases.length===1 ? releases[0] :
    {locator:'plan/release/group/'+fingerprint(releases),sha256:fingerprint(releases)}}
}
