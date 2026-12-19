// Assignment decisions are pure apart from explicit evidence, plan and policy reads.
import { requireReturnedRun } from './work-recovery.js'
import { readPlan } from './work-plan.js'
import { fingerprint } from './work-contracts.js'

export function decideAssignment(cmd, current, policy) {
  const {change:c,context,attempt}=cmd
  const {actor,now,controller}=policy
  if (c.op==='offer') return offer(cmd,current,policy)
  const v={...current}
  if (policy.relayed && v.permission!=='review') throw Error('Review permission required')
  if (c.op==='delivered') {
    if (actor!==controller || v.deliveredAt || v.state!=='offered' || Date.parse(v.acceptBy)<=Date.parse(now) ||
        v.policyRevision!==policy.policyRevision || policy.participants[v.participant]?.routeRevision!==v.routeRevision)
      throw Error('Invalid delivery receipt')
    policy.readSource(v.input,context)
    return {...v,deliveredAt:now}
  }
  if (v.policyRevision!==policy.policyRevision) throw Error('Changed policy')
  if (c.op==='verify') return verify(v,c,policy)
  if (actor!==v.participant || !hasRole(policy,actor,v.permission)) throw Error('Wrong participant')
  if (policy.participants[actor].routeRevision!==v.routeRevision) throw Error('Stale route')
  if (c.op==='accept') {
    if (v.state!=='offered' || Date.parse(v.acceptBy)<=Date.parse(now)) throw Error('Expired or unavailable offer')
    policy.readSource(v.input,context)
    if (v.plan) checkPlan(v.plan,policy)
    return {...v,state:'accepted',responsible:actor,nextAction:c.firstStep,
      checkAt:deadline(policy,c.firstEvidenceBy),acceptedAt:now}
  }
  if (c.op==='progress' && v.state==='held') resumeReview(v,policy,context)
  if (!['accepted','active'].includes(v.state)) throw Error('No accepted work')
  const checkAt=deadline(policy,c.checkAt)
  if (c.op==='block') return {...v,state:'held',responsible:controller,reason:c.reason,
    nextAction:c.resumeWhen,checkAt,heldFrom:v.state,heldBy:actor,resumeWhen:c.resumeWhen}
  if (c.op==='submit') policy.readSource(v.input,context)
  const proof=c.op==='progress'?c.evidence:c.result
  policy.readSource(proof,context)
  if (v.permission==='execute' && !v.jobMark) throw Error('Run unbound')
  if (c.op==='progress') {
    if ([v.input,...v.findings].some(x=>x.sha256===proof.sha256)) throw Error('No new progress evidence')
    return {...v,state:'active',responsible:actor,lastProgress:now,checkAt,findings:[...v.findings,proof],reason:null,nextAction:'Return the requested result'}
  }
  if (c.op==='submit' && v.permission==='execute') requireReturnedRun(v,policy)
  if (c.op==='submit') return {...v,state:'submitted',lastProgress:now,checkAt,result:c.result,
    responsible:v.returnTo,nextAction:'Verify the submitted revision',reason:null}
  throw Error('Invalid transition')
}

// Only the explicit worker:evidence condition lets a reviewer resume their own block.
// Never interpret free-text approval conditions or the presence of a file as a release.
function resumeReview(v,policy,context) {
  if (v.permission!=='review' || v.heldBy!==policy.actor || v.resumeWhen!=='worker:evidence' ||
      !['accepted','active'].includes(v.heldFrom)) throw Error('Hold requires separate resolution')
  policy.readSource(v.input,context)
  if (v.plan) checkPlan(v.plan,policy)
  v.state=v.heldFrom
  delete v.heldFrom
  delete v.heldBy
  delete v.resumeWhen
}

function hasRole(policy,who,role) {
  return Object.hasOwn(policy.participants,who) && policy.participants[who].roles.includes(role)
}

function deadline(policy,at) {
  const delta=Date.parse(at)-Date.parse(policy.now)
  const max=policy.maxMinutes*60000
  if (!Number.isFinite(max) || !(delta>0 && delta<=max)) throw Error('Deadline outside policy')
  return new Date(at).toISOString()
}

function checkPlan(plan,policy) {
  const actual=readPlan(policy.projectRoot ?? policy.root,plan.planId)
  if (!actual || actual.version!==plan.base_version || !actual.ready.includes(plan.step)) throw Error('Plan stale or step ineligible')
}

function offer({change:c,attempt,context},old,p) {
  if (!hasRole(p,p.actor,'request') || !hasRole(p,c.participant,c.permission) ||
      !hasRole(p,c.returnTo,'verify') || c.returnTo===c.participant) throw Error('Unauthorized review or role')
  if (c.policyRevision!==p.policyRevision || p.participants[c.participant].routeRevision!==c.routeRevision) throw Error('Stale policy or route')
  if (old && (old.state!=='retired' || old.request!==context.request ||
      old.attempt.assignment!==attempt.assignment || old.attempt.revision>=attempt.revision)) throw Error('Assignment already exists or stale')
  p.readSource(c.input,context)
  if (c.plan) checkPlan(c.plan,p)
  const planHash=c.permission==='execute' ? p.approveExecution?.({context,attempt,change:c})?.planHash : null
  if (c.permission==='execute' && !/^[a-f0-9]{64}$/.test(planHash)) throw Error('Execution requires verified approval and launch plan')
  const acceptBy=deadline(p,c.acceptBy)
  return {
    subject:context.subject,request:context.request,attempt,participant:c.participant,
    routeRevision:c.routeRevision,permission:c.permission,policyRevision:c.policyRevision,
    workflowRevision:c.workflowRevision,input:c.input,plan:c.plan,planHash,returnTo:c.returnTo,
    title:c.deliverable,criteria:c.criteria,acceptBy,state:'offered',responsible:p.controller,
    nextAction:'Confirm acceptance',checkAt:acceptBy,deliveredAt:null,lastProgress:null,
    jobMark:null,reason:null,findings:[],
  }
}

function verify(v,c,p) {
  if (v.state!=='submitted' || v.returnTo!==p.actor || !hasRole(p,p.actor,'verify') ||
      p.actor===v.participant || fingerprint(c.result)!==fingerprint(v.result)) throw Error('Verification scope mismatch')
  if (v.permission==='execute') requireReturnedRun(v,p)
  if (c.verification.sha256===c.result.sha256) throw Error('Independent evidence required')
  for (const proof of [v.input,v.result,c.verification]) p.readSource(proof,{subject:v.subject})
  return {...v,state:c.decision==='accept'?'verified':'retired',reason:c.reason,checkAt:null,
    responsible:p.controller,nextAction:c.decision==='accept'?'Review complete':'Offer scoped correction'}
}
