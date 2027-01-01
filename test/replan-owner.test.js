import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { replanProject } from './helpers/replan-project.js'
import { weekly, filing } from './helpers/filing-project.js'
import { applyChange, planFile, plansDir, readPlan } from '../lib/work-plan.js'
import { planDigest } from '../lib/work-execution.js'
import { fingerprint } from '../lib/work-contracts.js'

test('approval preserves commitments, returns the exact original even after another revision, never self-approves', t => {
  const p = replanProject(t)
  const cmd = p.review()
  const original = p.read('app','SHOW-1')
  const preview = p.preview(cmd)
  assert.equal(preview.kind, 'preview')
  assert.equal(preview.scope.baseVersion, 0)
  assert.equal(preview.items.length, 2)
  assert.equal(existsSync(plansDir(p.root)), false)
  const approval = p.prepare(cmd)
  assert.equal(approval.digest, preview.digest)
  const first = p.apply({...approval,request:cmd.request.toUpperCase()})
  const { planId } = preview.scope
  assert.equal(first.receipt.actor, 'reviewer')
  assert.equal(first.receipt.request, cmd.request)
  assert.equal(first.version, 1)
  assert.equal(first.planDigest, planDigest(p.root, planId))
  assert.equal(first.receipt.operationDigest, fingerprint({
    operation:cmd.operation, request:cmd.request, reason:cmd.reason, scope:preview.scope, previewDigest:preview.digest,
  }))
  assert.deepEqual(p.read('app','SHOW-1'), original)
  assert.deepEqual(p.events(), [])
  assert.deepEqual(p.apply(approval), first)
  assert.throws(() => p.apply({...approval, reason:'Instead change the target'}),/conflict/i)
  assert.throws(() => p.apply({...approval, request: randomUUID()}),/changed|stale/i)
  p.write('app','BASE-1',{priority:'P1'})
  const second = p.apply(p.prepare(p.review()))
  assert.equal(second.version, 2)
  assert.deepEqual(p.apply(approval), first)
  assert.deepEqual(p.history(cmd,1).revision, first)
  assert.deepEqual(p.history(cmd).revision, second)
  assert.equal(readPlan(p.root, planId).version,2)
  assert.equal(existsSync(join(p.root,'.compose','launches')),false)
})

test('a changed source, wrong reviewer, extra authority and revoked permissions cannot write or return a receipt', t => {
  const p = replanProject(t)
  const submitted = p.prepare(p.review())
  p.write('app','BASE-1',{priority:'P2'})
  assert.throws(() => p.apply(submitted), /changed|stale/i)
  const cmd = p.prepare(p.review())
  for (const key of ['by','actor','receipt','evidence','owner_quote','steps','start'])
    assert.throws(() => p.apply({...cmd, [key]: 'reviewer'}))
  assert.throws(() => p.apply({...cmd,values:{...cmd.values,proof:{}}}))
  const first = p.apply(cmd)
  const file = planFile(p.root, first.scope.planId)
  const raw = readFileSync(file)
  p.authorize({...p.policy, actor:'different'})
  assert.throws(() => p.apply(cmd),/conflict|denied/)
  p.policy.projects.app.replan.approve = false
  p.authorize(p.policy)
  assert.throws(() => p.apply(cmd),/denied|authority/)
  assert.deepEqual(readFileSync(file),raw)
  p.authorize({...p.policy,projects:{}})
  assert.throws(() => p.history(cmd), /denied/)
})

test('one qualified owner per receipt, completed outputs and original pending owners survive later decisions', async t => {
  const p = replanProject(t)
  const saved = await p.save(weekly)
  for (const project of ['data','app']) {
    const body = filing(saved,project)
    p.apply({...body,digest:p.preview(body).digest})
  }
  const proposed = project => {
    const cmd = p.review(project)
    cmd.values = {...cmd.values,proposal:saved.id,proposalRevision:saved.revision}
    return p.prepare(cmd)
  }
  const one = proposed('data'), stale = proposed('app')
  const first = p.apply(one)
  assert.deepEqual(first.pendingOwners,[one.scope.target].map(({workspace,project})=>({workspace,project})))
  assert.throws(() => p.apply(stale), /changed|stale/)
  const next = p.apply(proposed('app'))
  assert.deepEqual(next.pendingOwners,[])
  assert.notEqual(first.scope.planId,next.scope.planId)
  assert.deepEqual(p.apply(one),first)
  assert.deepEqual(p.history(one).pendingOwners,[])
  assert.equal(p.events().length,2)
  assert.deepEqual(readPlan(p.root,first.scope.planId).steps.map(s=>s.step).sort(),['BASE-1','READ-1'])
})

test('unreadable, incomplete or edited review history is never treated as a new plan', t => {
  const p = replanProject(t), cmd = p.prepare(p.review())
  const first = p.apply(cmd)
  const file = planFile(p.root,first.scope.planId), raw = readFileSync(file,'utf8')
  for (const damaged of ['',raw.trimEnd(),raw.replace('Keep completed work','Drop completed work'),raw.replace('"version":1','"version":2')]) {
    writeFileSync(file,damaged)
    assert.throws(() => p.preview(p.review()))
    assert.throws(() => p.apply(cmd))
    assert.equal(readFileSync(file,'utf8'),damaged)
  }
})

test('manual holds cannot vanish through a later approval, a table, or a generic state edit', t => {
  const p = replanProject(t), approved = p.apply(p.prepare(p.review()))
  const plan_id = approved.scope.planId
  const change = extra => applyChange(p.root,{plan_id,by:'reviewer',reason:'Wait for the decision',...extra})
  assert.equal(change({op:'hold',base_version:1,steps:['BASE-1']}).status,'accepted')
  const file = planFile(p.root,plan_id), held = readFileSync(file)
  const source = {file:'input.md',line:1,sha256:'a'.repeat(64)}
  for (const extra of [
    {op:'set_state',step:'BASE-1',state:'READY'}, {op:'remove_step',step:'BASE-1'},
    {op:'import',source,steps:[{step:'SHOW-1',depends_on:[],state:'READY'}]},
    {op:'set_depends_on',changes:[{step:'SHOW-1',depends_on:[]}]},
  ]) assert.equal(change({base_version:2,...extra}).status,'refused')
  assert.deepEqual(readFileSync(file),held)
  const preview = p.preview(p.review())
  assert.equal(preview.items.find(x=>x.work.work==='BASE-1').after.state, 'held')
  p.apply(p.prepare(p.review()))
  const view = readPlan(p.root,plan_id)
  assert.equal(view.steps.find(s=>s.step==='BASE-1').state_kind,'held')
  assert.equal(view.ready.length,0)
  assert.deepEqual(view.blocked,[{step:'SHOW-1',waiting_on:['BASE-1']}])
})
