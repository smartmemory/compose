// COMP-WORK-CONTROL-1 slice 1.3 fixture, on top of the 1.2 workspace. Two real local
// repositories, client and core, each with a bare remote whose main is the landed base.
// Commits are made by plumbing-free Git in throwaway folders. Never reads a user's data.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git, soon, workspace } from './work-execution-fixture.js'

// ---------------------------------------------------------------- 1. repositories
function repository(parent, name) {
  const path = join(parent, name), remote = join(parent, name + '-remote.git')
  mkdirSync(path)
  git(path, 'init', '-q')
  git(parent, 'init', '-q', '--bare', remote)
  const repo = { path, remote, commit: (file, text, message = file) => {
    writeFileSync(join(path, file), text)
    git(path, 'add', '.')
    git(path, 'commit', '-q', '--allow-empty', '-m', message)
    return git(path, 'rev-parse', 'HEAD')
  } }
  repo.tree = sha => git(path, 'rev-parse', sha + '^{tree}')
  repo.checkout = sha => git(path, 'checkout', '-q', '--detach', sha)
  repo.land = sha => git(path, 'push', '-q', '--force', remote, sha + ':refs/heads/main')
  repo.base = repo.commit('a.txt', name + ' base\n')
  repo.land(repo.base)
  return repo
}

// ---------------------------------------------------------------- 2. host policy
export const REVIEW_POLICY = { timing: 'before_merge', blockingSeverities: ['HIGH'], leadAcceptsUpTo: 'MEDIUM', reviewerConstraints: ['non_author'] }

function enroll(w, repos) {
  const { app } = w.config, { execution } = app
  execution.reviewPolicy = structuredClone(REVIEW_POLICY)
  for (const [name, { path, remote }] of Object.entries(repos))
    execution.repositories[name] = { path, remote, destinations: ['refs/heads/main'] }
  const people = { reviewer: ['review', 'lead'], second: ['lead'], plain: ['review'] }
  for (const [name, roles] of Object.entries(people)) {
    app.participants[name] = { roles: [], routeRevision: 'r-' + name }
    execution.authority[name] = { roles, routeRevision: 'r-' + name }
    execution.sessions.push({ id: 's-' + name, participant: name, project: 'app', expires: soon(60), job: 'job-' + name, model: 'model-' + name })
  }
}

/** File ship-1 for these features before it is assigned, as a person does. */
function file(w, codes) {
  w.config.app.participants.lead.roles.push('file')
  for (const code of codes) {
    mkdirSync(join(w.root, 'docs/features', code), { recursive: true })
    writeFileSync(join(w.root, 'docs/features', code, 'feature.json'), JSON.stringify({ code, description: 'Work ' + code, status: 'IN_PROGRESS' }))
  }
  const lead = w.as('lead')
  const { command } = lead.prepareIntake({ mode: 'intake', work: 'ship-1', request: 'R-ship-1', description: 'Filtered export',
    deliverable: 'An export of the chosen rows', criteria: ['Only chosen rows'], features: codes.map(code => ({ code })), dependencies: [] })
  lead.execute(command)
}

// ---------------------------------------------------------------- 3. review workspace
/** client A, core A and core B exist. Every commit has one author, worker, unless a test says otherwise. */
export function reviewWorkspace(t, { filed } = {}) {
  const w = workspace(t)
  const client = repository(w.parent, 'client'), core = repository(w.parent, 'core-lib')
  const repos = { client, corelib: core }
  enroll(w, repos)
  const as = (actor, options = {}) => w.as(actor, { session: 's-' + actor, ...options })
  const build = (actor, commits, extra = {}) => {
    const job = 'build-' + (w.config.app.execution.builds.length + 1)
    w.config.app.execution.builds.push({ job, work: 'ship-1', project: 'app', actor, session: 'sess-' + actor,
      model: 'model-w', proof: 'a'.repeat(64), commits, ...extra })
    return job
  }
  const clientA = client.commit('c.txt', 'client A\n'), coreA = core.commit('d.txt', 'core A\n')
  const coreB = core.commit('d.txt', 'core B\n')
  if (filed) file(w, filed)
  w.seed('ship-1')
  const trees = targets => Object.fromEntries(Object.entries(targets).map(([r, sha]) => [r, repos[r].tree(sha)]))
  const mergeOf = (targets, change = {}) => Object.fromEntries(Object.keys(targets).map(r =>
    [r, { destination: 'refs/heads/main', expectedBase: repos[r].base, tree: repos[r].tree(targets[r]), ...change[r] }]))
  let count = 0
  const propose = (targets, change) => w.request('ship-1', 'merge', 'propose-' + ++count, { targets, action: { merge: mergeOf(targets, change) } })
  const command = (actor, origin, action, key = action.op + '-' + ++count) => ({
    context: w.context('ship-1', actor, w.version('ship-1'), key),
    change: { op: 'execution', attempt: origin.issuedAttempt, step: 'merge', action } })
  const report = (text = 'The reviewed commits read well.\n') => w.source('report-' + ++count + '.md', text)
  const NONE = { HIGH: 0, MEDIUM: 0, LOW: 0, items: [] }
  const reviewAction = (reviewed, { actor = 'reviewer', ...change } = {}) => ({ op: 'record_review', reviewed, trees: change.trees ?? trees(reviewed),
    report: change.report ?? report(), verdict: 'pass', findings: NONE,
    reviewer: { actor, session: 's-' + actor, job: 'job-' + actor, model: 'model-' + actor, source: w.source('session-' + actor + '.txt') }, ...change })
  const review = (origin, reviewed, change = {}) => {
    const actor = change.actor ?? 'reviewer', body = command(actor, origin, reviewAction(reviewed, change))
    return as(actor).submitExecution(body)
  }
  // A decision is previewed first, then submitted with exactly that digest.
  const decide = (actor, origin, action, options) => {
    const body = command(actor, origin, action)
    const { previewDigest } = as(actor, options).previewExecution(body)
    return as(actor, options).submitExecution(body, { previewDigest })
  }
  const change = (reviewed, accepted, reviewRecord, reason = 'Checked the difference') =>
    ({ op: 'accept_change', reviewEvent: reviewRecord.receipt.event, reviewed, accepted, reason })
  const findings = (targets, ids, reviewRecord, reason = 'Known and tolerable') =>
    ({ op: 'accept_findings', reviewEvent: reviewRecord.receipt.event, findings: ids, targets, reason })
  const facts = origin => as('second').reviewFacts('ship-1', origin.issuedAttempt.attempt)
  const holds = origin => facts(origin).holds.map(h => h.code)
  return { ...w, as, build, client, core, git, trees, mergeOf, propose, command, report, reviewAction, review, decide,
    change, findings, facts, holds, A: { client: clientA, corelib: coreA }, B: { client: clientA, corelib: coreB } }
}

/** A findings block whose counts match its items. */
export function listed(...items) {
  const count = severity => items.filter(i => i.severity === severity).length
  return { HIGH: count('HIGH'), MEDIUM: count('MEDIUM'), LOW: count('LOW'), items }
}
