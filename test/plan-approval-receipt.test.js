import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { confirms, matches, ownersOf } from '../src/components/roadmap/reader/planRevision.js'

test('an approval reply and comparison must describe the requested owner, proposal, target and version',()=>{
  const [preview,approval,revision]=JSON.parse(readFileSync(new URL('../docs/features/COMP-V21-REPLAN/example.json',import.meta.url)))
  const {scope,request,reason}=approval, {owner,target,proposal,proposalRevision}=scope
  const command={...owner,code:target.work,values:{targetProject:target.project,proposal,proposalRevision},
    request,reason,scope,digest:approval.previewDigest}
  assert.ok(matches(preview,command))
  assert.ok(confirms(revision,command))
  for(const variant of [
    {version:revision.version+1},
    {scope:{...scope,baseVersion:scope.baseVersion+1}},
    {scope:{...scope,owner:{...owner,project:'OTHER'}}},
    {scope:{...scope,target:{...target,work:'OTHER'}}},
    {receipt:{...revision.receipt,version:revision.version+1}},
    {receipt:{...revision.receipt,subject:{...target,workspace:'OTHER'}}},
    {receipt:{...revision.receipt,event:''}},
    {receipt:{...revision.receipt,actor:''}},
  ]) assert.equal(confirms({...revision,...variant},command),false,JSON.stringify(variant))
  assert.equal(matches({...preview,scope:{...scope,proposalRevision:'a'.repeat(64)}},command),false)
})

test('the project picker and server stop at the same finished dependencies',()=>{
  for(const status of ['DONE','LANDED','SHIPPED','COMPLETE']) {
    const data={features:[
      {project:'app',code:'SHIP',depends_on:['data:INPUT']},
      {project:'data',code:'INPUT',status,depends_on:['past:OLD']},
      {project:'past',code:'OLD',status:'COMPLETE',depends_on:[]},
    ]}
    assert.deepEqual(ownersOf(data,{project:'app',work:'SHIP'}),['app','data'])
  }
})
