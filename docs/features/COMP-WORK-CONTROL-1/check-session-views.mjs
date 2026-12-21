// Offline V2.1 schema examples. This checks shape and direction, never live authorization.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import Ajv from 'ajv'
import addFormats from 'ajv-formats'

const registry = new Ajv({strict:true, ownProperties:true})
addFormats(registry)
for (const name of ['assignment','execution','session-view']) {
  registry.addSchema(JSON.parse(readFileSync(new URL(name+'-contract.json', import.meta.url))))
}
const view = registry.getSchema('urn:compose:session-view:1')
const execution = registry.getSchema('urn:compose:execution:1')
const ask = {session:'discussion', workspace:'test', asOf:'2026-12-16T13:15:00Z',
  freshness:'unknown', model:null, binding:null, tools:[]}
const work = {subject:{workspace:'test',project:'reports',work:'export'},version:3}
const run = {attempt:{assignment:'build',revision:1,attempt:'try-1'},requestEvent:'start',
  events:['read','verified'],calls:[{tool:'inspect',invocationEvent:'read',resultEvent:'verified'}]}
const bound = {...ask,binding:work}
const inspect = {...bound,binding:{...work,run},model:{provider:'example',name:'builder'},
  tools:[{id:'inspect',access:'read'},{id:'edit',access:'approval_required'}],freshness:'current'}
const headless = {...inspect,session:null,tools:[]}
for (const sample of [ask,bound,inspect,headless,{...inspect,freshness:'stale'}]) {
  assert.ok(view(sample),JSON.stringify(view.errors))
  assert.equal(execution(sample),false)
}
for (const invalid of [
  {...ask,session:null}, {...bound,session:null}, {...inspect,session:null},
  {...ask,approved:true}, {...ask,change:{op:'execution'}}, {...bound,binding:{...work,attempt:run.attempt}},
  {...ask,tools:[{id:'edit',access:'granted'}]}, {...inspect,model:{name:'builder'}},
  ...[{attempt:{attempt:'try-1'}},{requestEvent:''},{events:['read','read']},
    {calls:[{tool:'edit',resultEvent:'done'}]},{calls:[{...run.calls[0],args:'private'}]}]
    .map(change=>({...inspect,binding:{...work,run:{...run,...change}}}))
]) assert.equal(view(invalid),false,JSON.stringify(invalid))
console.log('Five read examples isolated from execution. Thirteen invalid views rejected.')
