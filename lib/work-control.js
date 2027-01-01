// One scoped command boundary for work, evidence and recovery. Actor and policy
// are supplied by the trusted host, never selected by the request body.
import { randomUUID } from 'node:crypto'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { commandKind, digest, fingerprint } from './work-contracts.js'
import { mapObservations, adoptObservations } from './work-adoption.js'
import { filingSource, linkHistory } from './work-link-service.js'
import { assignmentActivity } from './activity-handovers.js'
import { buildGrant } from './work-build-grant.js'
import { workJournal } from './work-journal.js'
import { prepareIntake, decideIntake, searchWork, workItems } from './work-intake.js'
import { decideAssignment } from './work-assignment.js'
import { decideRecovery } from './work-recovery.js'
import { auditOverride, checkExecutionCommand, isOverrideSubmit, previewDecision, submitExecution, recordServiceFact, executionHistory } from './work-execution.js'
import { isRequest, projectRecord } from './work-execution-records.js'
import { activeStops, controlSubject, isControlSubject, matchingStops, stopMatches, targetOf } from './work-execution-stops.js'
import { contributorsOf, evidenceState, pinnedRefs, readPinned } from './work-execution-evidence.js'
import { reviewFacts } from './work-execution-review.js'
import { filesBetween, reviewEvidence } from './review-evidence.js'
import { obligationsOf, reviewHistory } from './work-execution-review-rules.js'
import { evaluateAttempt, observationInputs } from './work-execution-policy.js'
import { dispatchClaim, reconcileClaim } from './work-execution-dispatch.js'
import { isExecutionBound } from './work-execution-claims.js'
import { requireEnabled } from './work-execution-settings.js'
import { executionWork, recoverable } from './work-execution-recovery.js'
import { compareObservation } from './work-execution-comparison.js'
import { compareHandoffs } from './work-handoff-comparison.js'
import { decideRelationship, relationshipsOf, reviewObservations, inverseRelationshipEdits } from './work-relationships.js'

export function createWorkController({root,policy,actor,clock=()=>new Date()}) {
  root=realpathSync(root)
  if (!policy.workspace || !policy.project || !policy.controller || !actor ||
      !(actor===policy.controller || Object.hasOwn(policy.participants,actor))) throw Error('Unknown actor or scope')
  const store=workJournal(root)
  const scoped = event => inScope(event.command.context.subject,policy)
  const read = () => store.read().filter(scoped)
  const list = () => [...group(read()).values()].map(project).filter(Boolean)
  const eventsFor = subject => read().filter(e=>fingerprint(subject)===fingerprint(e.receipt.subject))
  // Called only inside store.locked: a host policy is re-read there, so every write is
  // decided on the policy as it is now. A plain in-memory policy is the host itself.
  const trusted = (now,kind) => {
    const live=policy.reload ? {...policy,...policy.reload()} : policy
    if (!(actor===live.controller || Object.hasOwn(live.participants??{},actor))) throw Error('Unknown actor or scope')
    return {...live,root,actor,now,readPreview:store.readPreview,evidenceDir,
      readSource:(source,context)=>live.readSource
        ? live.readSource(source,{...context,relationship:kind==='relationship'})
        : readSource(root,source)}
  }
  const forSubject = (all,subject) => all.filter(e=>fingerprint(e.receipt.subject)===fingerprint(subject))
  const evidenceDir = join(root,'.compose','data','work-control','evidence')
  return {
    root,actor,list,journal:store.journal,
    // Only scoped receipt coordinates leave the controller.
    replayActivity:()=>assignmentActivity(read()),
    monitoring() {
      // A workspace stop lives outside the project and need not change the assignment version.
      const all=store.read(), events=all.filter(scoped), stops=activeStops(all)
      const items=[...group(events).values()].map(rows=>monitorAssignment(rows,stops)).filter(Boolean)
      return {items,records:workItems(events)}
    },
    // Read only: which offers of these days were on time, late or recovered.
    handoffComparison:range=>compareHandoffs([...group(read()).values()],{...range,now:clock().toISOString()}),
    prepareIntake:draft=>prepareIntake(draft,read(),{...policy,actor}),
    filings:()=>read().filter(e=>e.command.change.op==='file_work').map(({command})=>({
      work:command.context.subject.work,description:command.change.description
    })).reverse(),
    search:query=>searchWork(read(),query),
    status(work,key) {
      const subject={workspace:policy.workspace,project:policy.project,work}
      const events=eventsFor(subject)
      const selected=key?events.find(e=>e.receipt.idempotencyKey===key):events.at(-1)
      const filing=events.find(e=>e.command.change.op==='file_work')?.command
      return {
        ...(filing?{intake:filing.change,request:filing.context.request,filingSource:filingSource(filing)}:{}),
        relationships:linkHistory(events),
        view:events.length?project(events):null,
        receipt:selected?.receipt??null,
        record:selected?projectRecord(selected):null,
        executions:executionHistory(events),
        // 1.2: stops come from the whole workspace journal, never from this work's rows alone.
        controls:controlState(store.read(),events,subject),
        version:events.at(-1)?.receipt.version??0,
      }
    },
    // Internal only. Claim and launch synchronously in fn, then await the reply outside the lock.
    withBuildGrant(subject,fn) {
      return store.locked(all=>{
        const p=trusted(clock().toISOString(),'execution')
        if (!inScope(subject,p)) throw Error('Wrong project scope')
        return fn(buildGrant(all,forSubject(all,subject),p),p)
      })
    },
    // The stop check 1.5 runs before every dispatch, on the full journal under the writer lock.
    stopCheck(target) {
      if (!inScope(target.subject,policy)) throw Error('Wrong project scope')
      return store.locked(all=>matchingStops(all,target))
    },
    // Reread every pinned evidence copy this project's execution rows cite. Edited bytes refuse.
    verifyEvidence() {
      const shas=pinnedRefs(read())
      for (const sha of shas) readPinned(evidenceDir,sha)
      return shas.size
    },
    reviewReceipts:()=>new Map(read().map(({receipt})=>[receipt.operationDigest,receipt])),
    reviewAttempts() {
      const attempts=new Map()
      for (const {view} of read()) {
        if (view?.permission==='review') attempts.set(fingerprint([view.subject,view.attempt]),view)
      }
      return [...attempts.values()]
    },
    pending:()=>list().filter(v=>v.state==='offered' && !v.deliveredAt),
    links:subject=>relationshipsOf(eventsFor(subject)),
    inverse:(subject,id)=>inverseRelationshipEdits(eventsFor(subject),id),
    adopt:batch=>adoptObservations(batch,policy),
    observations(batch) {
      const mapped=mapObservations(batch,{...policy,root})
      return {...reviewObservations(mapped,policy),originals:batch.observations}
    },
    execute(command) {
      const kind=commandKind(command)
      // Execution has its own checked path. The assignment path must never store or skip it.
      if (kind==='execution') throw Error('Execution commands are not permitted on the assignment path')
      if (command.context.actor!==actor || !inScope(command.context.subject,policy) || isControlSubject(command.context.subject))
        throw Error('Wrong actor or project scope')
      return store.locked(all=>execute(store,all,forSubject(all,command.context.subject),command,kind,
        trusted(clock().toISOString(),kind)))
    },
    // The execution branch, ahead of assignment and recovery. A client reaches it through
    // work-service.js, only where the private host policy enabled execution.
    submitExecution(command,{previewDigest}={}) {
      const mine=subject=>inScope(subject,policy)
      const check=()=>checkExecutionCommand(command,actor,mine,policy.workspace)
      const submit=(all,p)=>submitExecution(store,all,forSubject(all,command.context.subject),command,{...p,previewDigest,observationInputs})
      if (!isOverrideSubmit(command)) {
        check()
        return store.locked(all=>submit(all,trusted(clock().toISOString(),'execution')))
      }
      // Every refusal of an override is recorded, including one refused before scoping.
      return store.locked(all=>{
        const p=trusted(clock().toISOString(),'execution')
        return auditOverride(store,all,command,mine,p,()=>{ check(); return submit(all,p) })
      })
    },
    // 1.5: a client reaches execution only on an opted-in host, and only as a known session.
    authenticateExecution({identity=true}={}) {
      const live=policy.reload ? {...policy,...policy.reload()} : policy
      requireEnabled(live.execution)
      if (identity) live.executionIdentity(clock().toISOString())
    },
    // The record a key already has, on this project's work or the workspace control record.
    executionRecord({subject,idempotencyKey}) {
      if (!inScope(subject,policy) && !(isControlSubject(subject) && subject.workspace===policy.workspace)) throw Error('Wrong project scope')
      const row=forSubject(store.read(),subject).find(e=>e.receipt.idempotencyKey===idempotencyKey)
      return row?projectRecord(row):null
    },
    controlVersion:()=>forSubject(store.read(),controlSubject(policy.workspace)).at(-1)?.receipt.version??0,
    // 1.3: the facts a lead decision binds. Read only. The submit proves them again.
    previewExecution(command) {
      checkExecutionCommand(command,actor,subject=>inScope(subject,policy),policy.workspace)
      return store.locked(all=>previewDecision(all,forSubject(all,command.context.subject),command,
        trusted(clock().toISOString(),'execution')))
    },
    // 1.3: what is proved now about one attempt's reviews, and what still holds it. Never an allow.
    reviewFacts(work,attempt) {
      const events=eventsFor({workspace:policy.workspace,project:policy.project,work})
      const origin=events.find(e=>e.issuedAttempt?.attempt===attempt)
      if (!origin) throw Error('Unknown attempt for this work')
      return reviewFacts(events,origin,trusted(clock().toISOString(),'execution'))
    },
    // COMP-ROOM-REVIEW: what is under review and what landed, for the works `wanted` picks. Read only.
    reviewEvidence(wanted,{numbers}={}) {
      const rows=read(), p=trusted(clock().toISOString(),'execution'), byWork=group(rows)
      return workItems(rows).filter(wanted).map(item=>({...item,evidence:reviewEvidence(byWork.get(item.work)??[],p,{numbers})}))
    },
    filesBetween:(from,to)=>filesBetween(trusted(clock().toISOString(),'execution'),from,to),
    // 1.4: one versioned decision for one attempt, from the declared Stratum package. Service only.
    async evaluateExecution({work,attempt},{evaluator}={}) {
      const subject={workspace:policy.workspace,project:policy.project,work}
      return evaluateAttempt({subject,attempt},{evaluator,
        locked:fn=>store.locked(all=>fn(store,all,trusted(clock().toISOString(),'execution')))})
    },
    // 1.5: consume one allow and start its one push. The bound executor only.
    async dispatchExecution(command,options={}) {
      checkExecutionCommand(command,actor,subject=>inScope(subject,policy),policy.workspace)
      return dispatchClaim(command,{...options,
        locked:fn=>store.locked(all=>fn(store,all,trusted(clock().toISOString(),'execution')))})
    },
    // 1.5: look again at a claim without a final result. Service only. Never starts anything.
    reconcileExecution({work,claimEvent}) {
      if (actor!==policy.controller) throw Error('Only the service reconciles on a wake')
      const subject={workspace:policy.workspace,project:policy.project,work}
      return store.locked(all=>reconcileClaim(store,all,trusted(clock().toISOString(),'execution'),{subject,claimEvent}))
    },
    // 1.5: what a wake has to look at. Empty unless the host switched execution on.
    executionWork() {
      const {execution}=policy.reload?policy.reload():policy
      return recoverable(execution) ? [...group(read()).entries()].map(([work,events])=>({work,...executionWork(events)})) : []
    },
    executionBound:view=>isExecutionBound(eventsFor(view.subject),view),
    // 1.4: an observed tool decision beside the frozen one. A pair without proof is not counted.
    compareExecution({work,observedEvent,correction,derived}) {
      const subject={workspace:policy.workspace,project:policy.project,work}
      return store.locked(all=>compareObservation(store,all,{subject,observedEvent,correction,derived},
        trusted(clock().toISOString(),'execution')))
    },
    recordServiceFact({work,key,baseVersion,op,entry}) {
      const subject={workspace:policy.workspace,project:policy.project,work}
      return store.locked(all=>recordServiceFact(store,all,forSubject(all,subject),{subject,key,baseVersion,op,entry},
        trusted(clock().toISOString(),'execution')))
    },
  }
}

function execute(store,all,events,command,kind,p) {
  const {context,change}=command
  const {actor,subject,baseVersion,idempotencyKey,request}=context
  const operationDigest=fingerprint(command)
  const previous=events.find(e=>e.receipt.idempotencyKey===idempotencyKey)
  if (previous) {
    if (previous.receipt.operationDigest!==operationDigest) throw Error('Idempotency key conflict')
    return result(previous)
  }
  if (baseVersion!==(events.at(-1)?.receipt.version ?? 0)) throw Error('Stale work version')
  if (change.op==='offer') checkExclusivity(command,all,p)
  const current=events.at(-1)?.view ?? null
  const receipt={subject,actor,at:p.now,request,idempotencyKey,operationDigest,
    event:randomUUID(),version:baseVersion+1,outcome:'applied',reason:change.reason ?? change.op}
  const {view,detail}=kind==='intake'
    ? decideIntake(command,all.filter(e=>inScope(e.receipt.subject,p)),p)
    : decide(command,kind,current,events,p)
  if (change.op==='preview') {
    store.savePreview(command,detail)
    return {detail,view}
  }
  const event={command,receipt,detail,view:view && {...view,version:receipt.version,asOf:p.now}}
  store.append(all,event)
  const saved=store.read().at(-1)
  if (saved.receipt.event!==receipt.event) throw Error('Unconfirmed write. Reconcile by original key.')
  return result(saved)
}

function checkExclusivity({change,context,attempt},events,policy) {
  for (const history of group(events.filter(e=>inScope(e.receipt.subject,policy))).values()) {
    const filing=history.find(e=>e.command.change.op==='file_work')?.command
    if (filing && (filing.context.subject.work===context.subject.work)!==(filing.context.request===context.request))
      throw Error('Request already bound to filed work')
    if (filing && filing.context.subject.work===context.subject.work &&
        policy.scopeFor(change.input.locator).module!==filing.change.module)
      throw Error('Filed module mismatch')
    const prior=history.at(-1).view
    if (!prior || prior.subject.work===context.subject.work) continue
    if (prior.request===context.request || history.some(e=>e.command.attempt?.attempt===attempt.attempt))
      throw Error('Request or attempt already bound to different work')
    if (change.permission==='execute' && prior.permission==='execute' &&
        !['verified','retired'].includes(prior.state) && prior.plan.planId===change.plan.planId &&
        prior.plan.step===change.plan.step) throw Error('Plan step already assigned')
  }
}

function decide(command,kind,current,events,p) {
  const {change,context,attempt}=command
  if (kind==='relationship') {
    if (!p.participants[p.actor]?.roles.includes('link')) throw Error('Relationship role required')
    const filing=events.find(e=>e.command.change.op==='file_work')?.command
    if (filing && context.request!==filing.context.request) throw Error('Filed request mismatch')
    const readSource=(source,ctx)=>{
      if (!source.locator.startsWith('work-intake:')) return p.readSource(source,ctx)
      if (!filing || fingerprint(source)!==fingerprint(filingSource(filing))) throw Error('Stale filing source')
      return {...source,identity:context.subject}
    }
    return {view:current,detail:decideRelationship(command,events,{...p,readSource})}
  }
  if (change.op==='offer') {
    if (events.some(e=>e.command.attempt?.attempt===attempt.attempt)) throw Error('Reused attempt')
  } else if (!current || current.request!==context.request || fingerprint(current.attempt)!==fingerprint(attempt)) {
    throw Error('Wrong request or attempt')
  }
  const view=kind==='assignment' ? decideAssignment(command,current,p) : decideRecovery(command,current,p)
  return {view,detail:null}
}

function readSource(root,source) {
  const file=resolve(root,source.locator)
  if (!file.startsWith(root+sep) || realpathSync(file)!==file || !statSync(file).isFile()) throw Error('Outside evidence scope')
  if (digest(readFileSync(file))!==source.sha256) throw Error('Evidence digest mismatch')
  return source
}

function result({receipt,view,detail}) { return {receipt,view,detail} }

// Human stops, tool refusals and assignment blocks stay independent histories. A
// re-evaluation is never a clearance. The digest changes whenever an active stop or
// open refusal for this work changes, even when the work version does not.
function controlState(all,events,subject) {
  const evidence=evidenceState(events)
  const stops=matchingStops(all,{subject})
  const holds=events.filter(e=>e.command.change.action?.op==='request_execution').map(e=>({
    attempt:e.issuedAttempt.attempt,requestEvent:e.receipt.event,stops:matchingStops(all,targetOf(e)).map(s=>s.event)}))
  const open=evidence.refusals.filter(r=>!r.cleared).map(r=>r.event)
  // 1.3 handoff: the verified contributor set per repository and commit, joined across records.
  return {stops,holds,...evidence,contributors:contributorsOf(events),...reviewHistory(events),
    obligations:obligationsOf(events),digest:fingerprint({stops:stops.map(s=>s.event),open})}
}
function inScope(subject,p) { return subject.workspace===p.workspace && subject.project===p.project }

function group(events) {
  const groups=new Map()
  for (const event of events) {
    const key=event.receipt.subject.work
    if (!groups.has(key)) groups.set(key,[])
    groups.get(key).push(event)
  }
  return groups
}

function project(events) {
  const view=events.at(-1).view
  if (!view) return null
  const history=events.filter(e=>e.command.attempt).map(({command:{change,attempt},receipt})=>({
    attempt,op:change.op,at:receipt.at,actor:receipt.actor,reason:receipt.reason,
    // Keep each progress version with its own event. The file may change
    // in place or serve another attempt. No file text enters the reading.
    ...(change.op==='progress' && change.evidence?.sha256 && {progressVersion:change.evidence.sha256}),
    evidence:(change.verification ?? change.result ?? change.evidence ?? change.input ?? change.runProof ?? change.proof ?? change.observation)?.locator
  }))
  return {...view,history}
}

// One scoped work history. The assignment attempt and its execution attempts have different IDs.
function monitorAssignment(events,stops) {
  const view=project(events)
  if (!view) return view
  const active=['accepted','active','held','uncertain'].includes(view.state)
  const requests=events.filter(isRequest)
  const issued=requests.filter(row=>active && row.receipt.request===view.request &&
    row.issuedAttempt.assignment===view.attempt.assignment && row.issuedAttempt.revision===view.attempt.revision)
  const attempts=new Set(issued.map(row=>row.issuedAttempt.attempt))
  const evidence=requests.length ? evidenceState(events) : null
  const toolRefusals=evidence?.refusals.filter(row=>!row.cleared && attempts.has(row.attempt)).length ?? 0
  // Dispatch blocks the whole work on an open claim. Canceling its assignment
  // settles neither the claim nor a matching stop. Other observations stay local.
  const open=evidence?.unresolved.filter(row=>attempts.has(row.attempt)) ?? []
  for (const claim of evidence?.dispatch.claims ?? [])
    if (claim.open && !attempts.has(claim.attempt)) open.push(claim)
  const unconfirmed=open.length
  // A review has no requests of its own. Only an earlier claim still open follows the work to it,
  // so stops and refusals add nothing to a review once every claim has its result.
  if (view.permission!=='execute' && !unconfirmed) return view
  if (!active && !unconfirmed) return view
  // A later request can change the lane or repository for one step. It cannot settle an earlier result.
  const latest=new Map(issued.map(row=>[row.command.change.step,row]))
  const pending=new Set(open.map(row=>row.attempt))
  const targets=requests.filter(row=>latest.get(row.command.change.step)===row || pending.has(row.issuedAttempt.attempt)).map(targetOf)
  // Until a request names a target, only a stop on the entire work or workspace is certain.
  const humanStops=stops.filter(({scope})=>targets.length
    ? targets.some(target=>stopMatches(scope,target))
    : !scope.step && !scope.lane && !scope.class && !scope.repositories && stopMatches(scope,{subject:view.subject})).length
  if (!humanStops && !toolRefusals && !unconfirmed) return view
  // Only the monitor's suggestion changes. The stored state, checks and assignment action stay intact.
  const nextAction=humanStops ? 'Wait for human clearance' : unconfirmed
    ? 'Check the original execution result' : 'Review the tool refusal'
  return {...view,nextAction,executionHolds:{humanStops,toolRefusals,unconfirmed}}
}
