// The same qualified decision must remain attributable after a service restart.
import './helpers/git-env-scrub.js'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { replanProject } from './helpers/replan-project.js'
import { cli, desktop, mcp } from './helpers/roadmap-interfaces.js'
import { planFile, plansDir } from '../lib/work-plan.js'

test('inspect on desktop, decide over MCP, verify by CLI and return to the same receipt', async t => {
  const p = replanProject(t)
  const post = await desktop(t,p.root), call = await mcp(t,p.root,'approve-revision')
  const cmd = p.review()
  const preview = await post('preview',cmd)
  assert.deepEqual(await call('preview',cmd),preview)
  assert.deepEqual(cli(p.root,'preview',cmd),preview)
  const request = {...cmd,scope:preview.scope,digest:preview.digest}
  assert.equal(await post('apply',request,'different-workspace'),409)
  const first = await call('apply',request)
  assert.deepEqual(await post('apply',request),first)
  assert.deepEqual(cli(p.root,'apply',request),first)
  const history = {workspace:cmd.workspace,project:cmd.project,code:cmd.code,operation:'plan-history',
    values:{...cmd.values,version:first.version}}
  const seen = await call('preview',history)
  assert.deepEqual(seen.revision,first)
  assert.deepEqual(seen.preview,preview)
  assert.deepEqual(cli(p.root,'preview',history),seen)
  assert.deepEqual(await post('preview',history),seen)
  assert.deepEqual(p.events(),[])
})

// The child exits with the result still in memory, before it can reply.
async function approve(root,command,loseResponse=false) {
  const service = new URL('../lib/roadmap-service.js', import.meta.url)
  const script = `import {roadmapService} from '${service.href}';
    try {
      const result = roadmapService(process.cwd(),'apply',JSON.parse(process.argv[1]))
      if (process.argv[2]==='true') process.exit(22)
      process.stdout.write(JSON.stringify(result))
    } catch(e) { process.stderr.write(e.message);process.exitCode=2 }`
  const child = spawn(process.execPath,['--input-type=module','-e',script,JSON.stringify(command),String(loseResponse)],
    {cwd:root,stdio:['ignore','pipe','pipe'],timeout:20000})
  let out='',err=''
  child.stdout.on('data', chunk => { out+=chunk })
  child.stderr.on('data', chunk => { err+=chunk })
  const [code] = await once(child,'close')
  return {code,out,err}
}

test('competing processes, interrupted answer, same key replay and project changes never create another revision', async t => {
  const p = replanProject(t), submitted = p.prepare(p.review())
  const contenders = [submitted,{...submitted,request:randomUUID()}]
  const results = await Promise.all(contenders.map(cmd=>approve(p.root,cmd,true)))
  assert.deepEqual(results.map(r=>r.code).sort(),[2,22],JSON.stringify(results))
  assert.match(results.find(r=>r.code===2).err,/changed|stale/)
  const winner = contenders[results.findIndex(r=>r.code===22)]
  const file = planFile(p.root,submitted.scope.planId), saved = readFileSync(file)
  assert.equal(saved.toString().trim().split('\n').length,1)
  const retry = await approve(p.root,winner)
  assert.equal(retry.code,0,retry.err)
  assert.deepEqual(JSON.parse(retry.out),p.history(submitted).revision)
  assert.deepEqual(saved,readFileSync(file))
  const other = p.prepare(p.review('app','BASE-1'))
  assert.throws(()=>p.apply({...other,request:winner.request}),/conflict/)
  assert.equal(readdirSync(plansDir(p.root)).filter(s=>s.endsWith('.jsonl')).length,1)
})
