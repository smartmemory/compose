import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { reviewedProject, reservation } from './helpers/reviewed-start.js'
import { reviewedInputs } from '../lib/replan-service.js'
import { checkSeat, acceptedOutputs } from '../lib/reviewed-admission.js'
import { fingerprint } from '../lib/work-contracts.js'

test('a dated capacity check protects the next manual reading without claiming a total job cost',async t=>{
  const p=await reviewedProject(t)
  const grant=p.asWorker().withBuildGrant(p.subject,g=>g)
  const {seat,who}=reservation(p)
  const check=(values={})=>checkSeat({...seat,...values},who,grant,p.entry)
  const answer=check()
  assert.equal(answer.admission.reservation,seat.reservation)
  assert.equal(answer.admission.proof.sha256,fingerprint(seat))
  assert.equal(answer.admission.expiresAt,seat.nextEvaluationAt)
  assert.equal(answer.estimate.overshootPossible,true)
  assert.equal(answer.estimate.nextCharge,seat.quota.nextCharge)
  const quota=values=>({quota:{...seat.quota,...values}})
  for (const bad of [
    {state:'released'}, {machine:'moved'}, {providerAccount:'other'}, {worker:'someone-else'},
    {subject:{...seat.subject,project:'other'}}, {unit:'other'}, {model:'other-model'}, {lane:'new'},
    {attempt:{...seat.attempt,attempt:randomUUID()}}, {reservation:''}, {online:false}, {slots:0},
    {used:seat.slots}, {requested:2}, {used:-1}, {used:0.1}, {evaluatedAt:new Date(Date.now()+999).toISOString()},
    {expiresAt:new Date().toISOString()}, {nextEvaluationAt:'unknown'}, {nextEvaluationAt:seat.evaluatedAt},
    quota({remaining:30,manualReserve:25,nextCharge:6}), quota({nextCharge:null}),quota({nextCharge:-1}),
    quota({remaining:101}),quota({remaining:0,manualReserve:0,nextCharge:0}), quota({manualReserve:-1}),
  ]) assert.throws(()=>check(bad),/reservation|quota|capacity|reading/i,JSON.stringify(bad))
  assert.equal(check(quota({remaining:30,manualReserve:25,nextCharge:5})).estimate.afterNext,25)
  assert.deepEqual(p.starts(),[])
})

test('completion alone cannot satisfy a consumer without reproducible examples and exact approved inputs',async t=>{
  const p=await reviewedProject(t,{prerequisite:true})
  const inspect=fn=>p.asWorker().withBuildGrant(p.subject,(grant,policy)=>fn(reviewedInputs(p.root,grant).requires,policy))
  const accepted=()=>inspect(acceptedOutputs)
  const requires=inspect(value=>value)
  assert.equal(requires.length,1)
  assert.equal(requires[0].producer.work,'BASE-1')
  assert.throws(accepted,/prerequisite/i)
  const output=p.w.source('output.txt','Guide v1')
  const positive={kind:'positive',example:'Known guide',expected:'Guide v1',observed:'Guide v1'}
  const negative={kind:'negative',example:'Missing guide',expected:'not found',observed:'not found'}
  const proof={...requires[0],outputs:[{name:'BASE-1',check:'dependency',output,examples:[positive,negative]}]}
  const issue=(changes={})=>{
    const evidence=p.w.source('checked.json',JSON.stringify({...proof,...changes}))
    p.app.execution.acceptedOutputs=[{reviewer:'lead',producer:proof.producer,consumer:p.subject,evidence}]
    return evidence
  }
  const ref=issue()
  assert.deepEqual(accepted(),[ref])
  for(const bad of [{revisionEvent:randomUUID()},{inputs:{}},{consumer:{...p.subject,work:'SHIP-1'}},
    ...[[positive],[negative],[positive,{...negative,observed:'Guide v1'}]].map(examples=>({outputs:[{...proof.outputs[0],examples}]})),
    {outputs:[]},{outputs:[{...proof.outputs[0],check:'unrelated'}]}]) {
    issue(bad)
    assert.throws(accepted,/prerequisite/i)
  }
  issue()
  p.app.execution.acceptedOutputs.push(p.app.execution.acceptedOutputs[0])
  assert.throws(accepted,/prerequisite/i)
  issue()
  p.app.execution.acceptedOutputs[0].reviewer='stranger'
  assert.throws(accepted,/prerequisite/i)
  issue()
  p.w.source('output.txt','Different document')
  assert.throws(accepted,/prerequisite/i)
  assert.deepEqual(p.starts(),[])
})
