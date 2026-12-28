// COMP-WORK-CONTROL-1 slice 1.5 fixture, on top of the 1.4 policy workspace. The host allows
// the isolated test mode, two disposable repositories with bare local remotes and one
// executor, worker. Claims can run in separate controller processes that a test holds or
// kills at a named point. Barriers are FIFOs and process exits. Never a sleep.
import { spawn, execFileSync } from 'node:child_process'
import { chmodSync, existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git } from './work-execution-fixture.js'
import { policyWorkspace, stub } from './work-policy-fixture.js'

// ---------------------------------------------------------------- 1. host opt in
export function enable(w, change = {}) {
  const { execution } = w.config.app
  Object.assign(execution, { enabled: true, mode: 'authoritative_test', workflow: 'release',
    dispatch: { enabled: true, workflow: 'release', lanes: ['example'], repositories: ['client', 'corelib'], executor: 'worker' } }, change)
  const roles = execution.authority.worker.roles
  if (!roles.includes('dispatch')) roles.push('dispatch')
}

// ---------------------------------------------------------------- 2. one controller process
const url = file => JSON.stringify(new URL('../../lib/' + file, import.meta.url).href)
const script = `
const [root, session, body, mode, entry] = process.argv.slice(1)
const { openLocalWork } = await import(${url('work-control-host.js')})
const { startPush } = await import(${url('work-execution-push.js')})
const { packageEvaluator } = await import(${url('work-execution-policy.js')})
const die = () => process.kill(process.pid, 'SIGKILL')
// Named crash points: after the claim is stored but before the effect, and after it.
const start = { 'die-before': die, 'die-after': (...args) => ({ done: startPush(...args).done.then(die) }) }[mode] ?? startPush
process.stdout.write('ready\\n')
await new Promise(resolve => process.stdin.once('data', resolve))
process.stdin.destroy()
try {
  const record = await openLocalWork(root, { session }).dispatchExecution(JSON.parse(body), { evaluator: entry ? packageEvaluator({ entry }) : {}, start })
  process.stdout.write(JSON.stringify({ record }))
} catch (error) { process.stdout.write(JSON.stringify({ error: error.message })) }
`

/** Resolves once the process is loaded and waiting. go() releases it, done is its answer. */
export async function claimer(root, command, { mode = 'run', session = 's-worker', entry = '' } = {}) {
  const proc = spawn(process.execPath, ['--input-type=module', '-e', script, root, session, JSON.stringify(command), mode, entry], { stdio: ['pipe', 'pipe', 'inherit'] })
  let out = '', loaded
  const ready = new Promise(resolve => { loaded = resolve })
  proc.stdout.on('data', data => { out += data; if (out.startsWith('ready\n')) loaded() })
  const done = new Promise((resolve, reject) => {
    proc.once('error', reject)
    proc.once('close', (code, signal) => { loaded(); resolve({ code, signal, ...JSON.parse(out.replace('ready\n', '') || '{}') }) })
  })
  await ready
  return { done, go: () => { proc.stdin.write('go\n'); return done }, kill: () => { proc.kill('SIGKILL'); return done } }
}

// ---------------------------------------------------------------- 3. a remote that waits
/** The remote's own hook reports its arrival and waits for a release, so the push is provably in flight. */
export function gate(w, remote) {
  const arrived = join(w.parent, 'arrived'), release = join(w.parent, 'release'), hook = join(remote, 'hooks', 'pre-receive')
  execFileSync('mkfifo', [arrived, release])
  writeFileSync(hook, '#!/bin/sh\necho up > "' + arrived + '"\nread answer < "' + release + '"\ntest "$answer" = go\n')
  chmodSync(hook, 0o755)
  return {
    reached: () => new Promise((resolve, reject) => spawn('cat', [arrived]).once('error', reject).once('close', resolve)),
    open: (answer = 'go') => execFileSync('sh', ['-c', 'echo "$1" > "$2"', '_', answer, release]) }
}

// ---------------------------------------------------------------- 4. dispatch workspace
export function dispatchWorkspace(t, options = {}) {
  const w = policyWorkspace(t, { evaluator: stub(), ...options })
  enable(w)
  let count = 0
  const claimOf = (origin, decision, repository, { actor = 'worker', key = 'claim-' + ++count } = {}) => ({
    context: w.context('ship-1', actor, decision.receipt.version, key),
    change: { op: 'execution', attempt: origin.issuedAttempt, step: 'merge',
      action: { op: 'claim_dispatch', decisionEvent: decision.receipt.event, repository } } })
  const allow = async origin => {
    const decision = await w.evaluate(origin)
    if (decision.entry.verdict !== 'allow') throw Error('fixture expected an allow: ' + JSON.stringify(decision.entry))
    return decision
  }
  const dispatch = (command, extra = {}) => w.as('worker').dispatchExecution(command, { evaluator: {}, ...extra })
  const tip = name => git(w[name === 'client' ? 'client' : 'core'].remote, 'rev-parse', 'refs/heads/main')
  const state = () => w.as('lead').status('ship-1').controls.dispatch
  const wake = () => { const work = w.system(); return work.executionWork().flatMap(({ work: id, claims }) =>
    claims.map(claimEvent => work.reconcileExecution({ work: id, claimEvent }))) }
  const launchers = () => { const dir = join(w.dir, 'launch'); return existsSync(dir) ? readdirSync(dir) : [] }
  const actions = op => w.rows().filter(r => r.command.change?.action?.op === op)
  return { ...w, claimOf, allow, dispatch, tip, state, wake, launchers, actions }
}
