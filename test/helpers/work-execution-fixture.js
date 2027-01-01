// COMP-WORK-CONTROL-1 slice 1.2 fixture. One disposable workspace with two registered
// projects (app at the root, other nested), real local Git repositories and a bare
// remote, the real plan writer and the real host policy file. Seeds go through the
// authenticated offer and accept transitions only. Never reads a user's data.
import './git-env-scrub.js'  // strip inherited GIT_* env on import (git-sandbox-guard)
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir, userInfo } from 'node:os'
import { execFileSync, spawn } from 'node:child_process'
import { applyChange } from '../../lib/work-plan.js'
import { digest } from '../../lib/work-contracts.js'
import { openLocalWork } from '../../lib/work-control-host.js'
import { planDigest } from '../../lib/work-execution.js'
import { controlSubject } from '../../lib/work-execution-stops.js'

// ---------------------------------------------------------------- 1. git
export function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim()
}

function repositories(parent) {
  const repo = name => {
    const path = join(parent, name)
    mkdirSync(path)
    git(path, 'init', '-q')
    writeFileSync(join(path, 'a.txt'), name + ' base\n')
    git(path, 'add', '.')
    git(path, 'commit', '-qm', 'base')
    return path
  }
  const core = repo('core'), web = repo('web')
  const remote = join(parent, 'core-remote.git')
  git(parent, 'init', '-q', '--bare', remote)
  const base = git(core, 'rev-parse', 'HEAD')
  git(core, 'push', '-q', remote, 'HEAD:refs/heads/main')
  writeFileSync(join(core, 'a.txt'), 'core change\n')
  git(core, 'commit', '-qam', 'change')
  const head = git(core, 'rev-parse', 'HEAD')
  return { core, web, remote, base, head, tree: git(core, 'rev-parse', 'HEAD^{tree}'), webHead: git(web, 'rev-parse', 'HEAD') }
}

// ---------------------------------------------------------------- 2. host policy
const plan = { planId: 'app/build', step: 'ship', base_version: 1 }
export const soon = (minutes = 10) => new Date(Date.now() + minutes * 60000).toISOString()

function policies(name, repos) {
  const repositories = { core: { path: repos.core, remote: repos.remote }, web: { path: repos.web } }
  const session = (id, participant, project, minutes = 60) => ({ id, participant, project, expires: soon(minutes) })
  const app = { workspace: name, project: 'app', controller: 'compose', policyRevision: '1', maxMinutes: 30,
    participants: { lead: { roles: ['request', 'verify'], routeRevision: 'l' }, worker: { roles: ['execute'], routeRevision: 'w' },
      observer: { roles: [], routeRevision: 'o' }, boss: { roles: [], routeRevision: 'b' }, laner: { roles: [], routeRevision: 'n' },
      stranger: { roles: [], routeRevision: 's' } },
    execution: { lanes: ['example', 'fast'], steps: ['build', 'test', 'review', 'merge', 'deploy'], mode: 'shadow', repositories,
      authority: { lead: { roles: ['stop', 'workspace_stop', 'lead'], routeRevision: 'l' },
        observer: { roles: ['observe', 'record'], routeRevision: 'o' }, boss: { roles: ['owner'], routeRevision: 'b' },
        laner: { roles: ['workspace_stop'], routeRevision: 'n', lanes: ['fast'] }, worker: { roles: ['lead'], routeRevision: 'w' } },
      sessions: [session('s-lead', 'lead', 'app'), session('s-obs', 'observer', 'app'), session('s-boss', 'boss', 'app'),
        session('s-laner', 'laner', 'app'), session('s-worker', 'worker', 'app'), session('s-stranger', 'stranger', 'app'),
        session('s-old', 'lead', 'app', -1)],
      builds: [] },
    executionApprovals: [] }
  const other = { workspace: name, project: 'other', controller: 'compose', policyRevision: '1', maxMinutes: 30,
    participants: { lead: { roles: ['request', 'verify'], routeRevision: 'x' }, keeper: { roles: [], routeRevision: 'k' } },
    execution: { lanes: ['example', 'fast'], steps: ['merge'], mode: 'shadow', repositories,
      authority: { lead: { roles: ['stop', 'lead', 'owner'], routeRevision: 'x' }, keeper: { roles: ['workspace_owner'], routeRevision: 'k' } },
      sessions: [session('o-lead', 'lead', 'other'), session('o-keeper', 'keeper', 'other')] } }
  return { app, other }
}

// ---------------------------------------------------------------- 3. workspace
export function workspace(t, { launcher = false } = {}) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), launcher ? 'test_launch_executor_' : 'compose-evidence-')))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const root = join(parent, 'ws'), dir = join(root, '.compose/data/work-control'), name = 'ws'
  mkdirSync(dir, { recursive: true })
  mkdirSync(join(root, 'other/.compose'), { recursive: true })
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ project: { name: 'app', lanes: [], modules: [] },
    projects: { roots: ['.', 'other'] } }))
  writeFileSync(join(root, 'other/.compose/compose.json'), JSON.stringify({ project: { name: 'other', modules: [] } }))
  const created = applyChange(root, { op: 'create', plan_id: plan.planId, by: 'lead', reason: 'prepare',
    base_version: 0, unit: 'app', steps: [plan.step, 'ship-b'].map(step => ({ step, depends_on: [], state: 'READY' })) })
  assert.equal(created.status, 'accepted', created.reason)
  const repos = repositories(parent)
  const config = policies(name, repos)
  const source = (locator, text = locator) => {
    writeFileSync(join(root, locator), text)
    return { locator, sha256: digest(text) }
  }
  const setPolicy = (actor, project = 'app') => writeFileSync(join(dir, 'policy.json'),
    JSON.stringify({ ...config[project], accounts: { [userInfo().username]: actor } }))
  const block = (work, reason) => as('worker').execute({ context: context(work, 'worker', version(work), 'block-' + work),
    attempt: { assignment: 'A-' + work, revision: 1, attempt: 'offer-' + work },
    change: { op: 'block', reason, resumeWhen: 'owner', checkAt: soon(5) } })
  const SESSIONS = { lead: 's-lead', observer: 's-obs', boss: 's-boss', laner: 's-laner', worker: 's-worker', stranger: 's-stranger' }
  const as = (actor, { project = 'app', session = project === 'app' ? SESSIONS[actor] : { lead: 'o-lead', keeper: 'o-keeper' }[actor] } = {}) => {
    setPolicy(actor, project)
    return openLocalWork(root, { session })
  }
  const system = () => { setPolicy('lead'); return openLocalWork(root, { system: true }) }
  const subject = (work, project = 'app') => ({ workspace: name, project, work })
  const context = (work, actor, baseVersion, idempotencyKey, project = 'app') =>
    ({ subject: subject(work, project), request: 'R-' + work, actor, baseVersion, idempotencyKey })
  // One execute assignment per plan step: ship-2 takes the second step.
  function seed(work) {
    const step = work === 'ship-2' ? 'ship-b' : plan.step
    config.app.executionApprovals.push({ work, ...plan, step, participant: 'worker', assignment: 'A-' + work, revision: 1,
      planDigest: planDigest(root, plan.planId), expires: soon(60) })
    const attempt = { assignment: 'A-' + work, revision: 1, attempt: 'offer-' + work }
    as('lead').execute({ context: context(work, 'lead', version(work), 'offer-' + work), attempt,
      change: { op: 'offer', participant: 'worker', routeRevision: 'w', workflowRevision: 'build', input: source('brief'),
        plan: { ...plan, step }, permission: 'execute', deliverable: 'Ship it', criteria: ['merged'], returnTo: 'lead', acceptBy: soon(10), policyRevision: '1' } })
    as('worker').execute({ context: context(work, 'worker', version(work), 'accept-' + work), attempt,
      change: { op: 'accept', firstStep: 'Start', firstEvidenceBy: soon(20) } })
  }
  // The work version, read from the journal itself so no handle is opened (opening rewrites the policy file).
  const version = (work, project = 'app') => versionOf(subject(work, project))
  const request = (work, step, key, { action = {}, targets = { core: repos.head } } = {}) => as('worker').submitExecution({
    context: context(work, 'worker', version(work), key),
    change: { op: 'execution', assignment: 'A-' + work, revision: 1, step,
      action: { op: 'request_execution', class: 'ordinary', lane: 'example', input: source('brief'),
        ...(step === 'merge' ? { targets, merge: Object.fromEntries(Object.keys(targets).map(r =>
          [r, { destination: 'refs/heads/main', expectedBase: repos.base, tree: repos.tree }])) } : {}), ...action } } })
  // A follow-up on an issued attempt, submitted by `actor` on its own session.
  const follow = (actor, work, origin, key, action, { project = 'app' } = {}) => as(actor, { project }).submitExecution({
    context: context(work, actor, version(work), key), change: { op: 'execution', attempt: origin.issuedAttempt,
      step: origin.entry.change.step, action } })
  const stop = (actor, scope, key, { project = 'app', reason = 'hold on' } = {}) => {
    const work = scope.work, subj = work ?? controlSubject(name)
    return as(actor, { project }).submitExecution({ context: { subject: subj, request: 'R-stop', actor, baseVersion: versionOf(subj), idempotencyKey: key },
      change: { op: 'stop', scope, reason } })
  }
  const clear = (actor, stopRecord, key, { project = 'app', scope = stopRecord.entry.change.scope, reason = 'resolved' } = {}) => {
    const subj = stopRecord.receipt.subject
    return as(actor, { project }).submitExecution({ context: { subject: subj, request: 'R-stop', actor, baseVersion: versionOf(subj),
      idempotencyKey: key }, change: { op: 'clear_stop', scope, stopEvent: stopRecord.receipt.event, reason } })
  }
  const journal = () => readFileSync(join(dir, 'events.jsonl'), 'utf8')
  const rows = () => journal().trim().split('\n').map(line => JSON.parse(line))
  const versionOf = subj => { try { return rows().filter(r => JSON.stringify(r.receipt.subject) === JSON.stringify(subj)).length } catch { return 0 } }
  return { parent, root, dir, name, repos, config, source, setPolicy, as, system, subject, context, seed, request, follow, block,
    stop, clear, journal, rows, versionOf, version, child: (mode, body) => child(root, mode, body) }
}

// ---------------------------------------------------------------- 4. evidence builders
export function author(w, job, overrides = {}) {
  const text = 'build proof ' + job
  const src = w.source('proof-' + job + '.txt', text)
  w.config.app.execution.builds.push({ job, work: 'ship-1', project: 'app', actor: 'worker', session: 'w-sess', model: 'model-a',
    proof: src.sha256, commits: { core: [w.repos.head] }, ...overrides })
  return { actor: overrides.actor ?? 'worker', session: overrides.session ?? 'w-sess', job, model: overrides.model ?? 'model-a', source: src }
}

export function result(w, status, extra = {}) {
  return { status, code: status === 'refused' ? 'policy-refused' : status, reason: status, evidence: w.source('out-' + status + '.txt'), ...extra }
}

export const refusal = (w, origin) => ({ op: 'observe_decision', requestEvent: origin.receipt.event, verdict: 'refuse',
  reasonCode: 'missing-review', tool: 'land_repo', toolVersion: '1', observedAt: '2026-12-21T10:00:00Z', evidence: w.source('tool-log.txt') })

// ---------------------------------------------------------------- 5. separate processes
const HOST = new URL('../../lib/work-control-host.js', import.meta.url).href
const script = `
const [root, body] = process.argv.slice(1)
const { openLocalWork } = await import(${JSON.stringify(HOST)})
try {
  const input = JSON.parse(body)
  process.stdout.write(JSON.stringify({ ok: openLocalWork(root, { session: input.session }).status(input.work) }))
} catch (error) { process.stdout.write(JSON.stringify({ error: error.message })) }
`
function child(root, mode, body) {
  const proc = spawn(process.execPath, ['--input-type=module', '-e', script, root, JSON.stringify(body)], { stdio: ['ignore', 'pipe', 'pipe'] })
  return new Promise((resolve, reject) => {
    let out = '', err = ''
    proc.stdout.on('data', d => { out += d })
    proc.stderr.on('data', d => { err += d })
    proc.on('error', reject)
    proc.on('close', code => resolve({ code, err, ...(out ? JSON.parse(out) : {}) }))
  })
}
