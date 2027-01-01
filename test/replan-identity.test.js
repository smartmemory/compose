import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {claimStart,launchReceipts, privateLaunchReceipts} from '../lib/roadmap-launch-receipts.js'
import {boundProject, boundStart} from './helpers/replan-cases-bound.js'

for (const feature of ['BASE-1','data:BASE-1']) test('use the bound owner even when the display label is '+feature, async t=>{
  const p=boundProject(t)
  const row=await boundStart(p,{project:'data',work:'BASE-1',feature})
  assert.equal(row.state,'pending')
  const [kept]=privateLaunchReceipts(p.root),[shown]=launchReceipts(p.root)
  assert.equal(kept.binding.subject.project,'data')
  assert.equal(shown.binding,undefined)
  assert.equal(p.look('app','SHOW-1').items.find(i=>i.work.work==='BASE-1').after.state,'placed')
  assert.equal(p.look('data','BASE-1').items[0].after.state,'held')
})

test('only a verified project distinguishes a short code from a different bound claim', async t=>{
  const p=boundProject(t)
  const {workspace}=await boundStart(p,{project:'data',work:'BASE-1',feature:'BASE-1'})
  const proposal={workspace,feature:'BASE-1',unit:'app-unit',lane:'independent',request:randomUUID(),digest:'legacy'}
  const subject={workspace,project:'app',work:'BASE-1'}
  assert.throws(()=>claimStart(p.root,proposal),/previous/)
  assert.throws(()=>claimStart(p.root,{...proposal,review:{subject:{...subject,project:'data'}}}),/previous/)
  assert.throws(()=>claimStart(p.root,{...proposal,review:{subject:{...subject,work:'other'}}}),/changed/)
  assert.equal(claimStart(p.root,{...proposal,review:{subject}}),null)
  assert.equal(p.look('app','SHOW-1').items.find(i=>i.work.work==='BASE-1').after.state,'held')
})
