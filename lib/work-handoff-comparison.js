/**
 * work-handoff-comparison.js — handoffs that were on time, late or recovered, over one period (COMP-ROOM-LEARNING,
 * LEARNING-6). Pure: reads the events of the work journal, which stays the only record. Nothing is written or decided.
 *
 * One item is one attempt, so a delivery that was repeated counts once. The period is the UTC day of the offer.
 *   onTime     no check was missed so far
 *   late       a check time passed while someone was expected to act, and no step of the work followed
 *   recovered  late, and then accepted, reported on, returned or verified; or a new attempt that took over from a late one
 * A time that is missing or reversed is unknown, never 0 and never taken from another step or attempt.
 *
 * 1. One attempt: attemptsOf
 * 2. The period: compareHandoffs
 */
import { amounts, MIN_KNOWN } from './lane-measures.js'
import { isExecutionBound } from './work-execution-claims.js'

const STEPS=['offer','delivered','accept','progress','block','submit','verify','retire','inspect','reconcile','bind_run']
const WORK=['accept','progress','submit','verify']
const CHECKS=['delivered','reconcile','bind_run']
const WAITING=['offered','accepted','active','submitted','uncertain']
const DAY=86_400_000
export const GROUPS=['onTime','late','recovered']
export const TIMES=['acceptance','firstEvidence','verification']

// ---- 1. One attempt ------------------------------------------------------------------------------------------------
/** The checks that were missed: when each was due and what the work was waiting in. */
function missedChecks(events,now) {
  const missed=[]
  for (const [i,{command:{change},receipt,view}] of events.entries()) {
    const before=events[i-1]?.view
    if (!before || !WAITING.includes(before.state)) continue
    const found=()=>missed.push({index:i,waitingIn:before.state,dueAt:before.checkAt??null,foundAt:receipt.at})
    // The controller looks again on its own schedule. Only what it finds missing makes the work late.
    if (change.op==='inspect') found()
    else if (CHECKS.includes(change.op)) { if (view.state==='uncertain' && before.state!=='uncertain') found() }
    else if (before.checkAt && Date.parse(receipt.at)>Date.parse(before.checkAt)) found()
  }
  const last=events.at(-1).view
  if (last.checkAt && WAITING.includes(last.state) && Date.parse(last.checkAt)<Date.parse(now))
    missed.push({index:events.length,waitingIn:last.state,dueAt:last.checkAt,foundAt:null})
  return missed
}

function minutes(from,to) {
  if (!from || !to) return {value:null,missing:'none'}
  const ms=Date.parse(to)-Date.parse(from)
  return ms>=0 ? {value:ms/60_000,missing:null} : {value:null,missing:'unreadable'}
}

/** The same three spans the Monitor shows for one review. */
function timesOf(events,view) {
  const first=op=>events.find(e=>e.command.change.op===op)?.receipt.at
  return {
    acceptance:minutes(view.deliveredAt,first('accept')),
    firstEvidence:minutes(first('accept'),first('progress')),
    verification:minutes(first('submit'),view.state==='verified' && first('verify')),
  }
}

function attemptOf(events,all,now) {
  const {view,command:{attempt}}=events.at(-1)
  const missed=missedChecks(events,now)
  const steps=events.map(({command:{change},receipt})=>({
    op:change.op,at:receipt.at,actor:receipt.actor,
    evidence:Boolean(change.verification ?? change.result ?? change.evidence ?? change.input ?? change.runProof ?? change.proof),
  }))
  const worked=from=>events.some((e,i)=>i>=from && WORK.includes(e.command.change.op))
  return {
    attempt,work:view.subject.work,title:view.title,state:view.state,offeredAt:events[0].receipt.at,
    group:missed.length ? (worked(missed[0].index) ? 'recovered' : 'late') : 'onTime',
    // Work with an execution request is watched elsewhere: its checks say nothing about lateness here.
    unwatched:isExecutionBound(all,view),worked:worked(0),
    replaces:false,missed:missed.map(({index,...rest})=>rest),steps,times:timesOf(events,view),
  }
}

/** Every attempt of one work item, a replacement of a late attempt marked as such. */
export function attemptsOf(events,now) {
  const byAttempt=new Map()
  for (const event of events) {
    const {attempt,change}=event.command
    if (!attempt || !event.view || !STEPS.includes(change.op)) continue
    const key=JSON.stringify([attempt.assignment,attempt.revision,attempt.attempt])
    byAttempt.set(key,[...(byAttempt.get(key)??[]),event])
  }
  const attempts=[...byAttempt.values()].map(own=>attemptOf(own,events,now))
  for (const item of attempts) {
    item.replaces=item.worked && attempts.some(earlier=>earlier.attempt.assignment===item.attempt.assignment &&
      earlier.attempt.revision<item.attempt.revision && earlier.state==='retired' && earlier.group==='late' && !earlier.unwatched)
    if (item.replaces && item.group==='onTime') item.group='recovered'
  }
  return attempts
}

// ---- 2. The period -------------------------------------------------------------------------------------------------
/** Midnight UTC of a YYYY-MM-DD day, NaN for anything else. */
export function utcDay(date) {
  if (typeof date!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN
  const time=Date.parse(date+'T00:00:00Z')
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(date) ? time : NaN
}

function summary(items) {
  return {
    count:items.length,
    open:items.filter(i=>!['verified','retired'].includes(i.state)).length,
    verified:items.filter(i=>i.state==='verified').length,
    times:Object.fromEntries(TIMES.map(id=>[id,amounts(items.map(i=>i.times[id]))])),
  }
}

/** `histories`: the events of each work item, oldest first. */
export function compareHandoffs(histories,{from,through,now}) {
  const first=utcDay(from), until=utcDay(through)+DAY
  if (!(first<until)) throw Error('Choose a valid date range')
  const all=histories.flatMap(events=>attemptsOf(events,now))
  const inside=all.filter(i=>Date.parse(i.offeredAt)>=first && Date.parse(i.offeredAt)<until)
  const watched=inside.filter(i=>!i.unwatched)
  const items=watched.map(({attempt,unwatched,worked,...rest})=>rest)
    .sort((a,b)=>Date.parse(b.offeredAt)-Date.parse(a.offeredAt))
  return {
    from,through,minKnown:MIN_KNOWN,count:items.length,
    unwatched:inside.length-watched.length,
    undated:all.filter(i=>!Number.isFinite(Date.parse(i.offeredAt))).length,
    groups:Object.fromEntries(GROUPS.map(g=>[g,summary(items.filter(i=>i.group===g))])),
    items,
  }
}
