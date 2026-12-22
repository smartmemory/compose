// COMP-WORK-CONTROL-1 1.2. Verified authorship, observed outcomes and tool refusals.
// What a tool reported, what an author delivered and what a person stopped stay
// independent facts. Nothing here grants dispatch: live claims arrive in 1.5.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { digest, fingerprint } from './work-contracts.js'
import { writeWhole } from './work-journal.js'
import { issuerOf, requireLane } from './work-execution-stops.js'
import { verifyOverride } from './work-override.js'

// ---------------------------------------------------------------- 1. identity and evidence
/** The host-derived execution identity, read live inside the lock. Missing means no authority. */
export function requireIdentity(p, roles) {
  if (typeof p.executionIdentity !== 'function') throw Error('No execution authority: no authenticated host identity')
  const identity = p.executionIdentity(p.now)
  if (!identity || identity.participant !== p.actor) throw Error('No execution authority')
  if (roles && !roles.some(role => identity.roles.includes(role))) throw Error('Execution role required: ' + roles.join(' or '))
  return identity
}

/** Every pinned evidence file these journal rows cite. */
export const pinnedRefs = rows => new Set(rows.flatMap(e => Array.isArray(e.detail?.pinned) ? e.detail.pinned : []))

/** Copy the exact bytes into the private evidence store, or confirm the pinned copy is intact.
 * A damaged copy no journal row cites is left over from an interrupted write and is replaced. */
export function pinEvidence(p, source) {
  if (typeof p.readEvidence !== 'function' || !p.evidenceDir) throw Error('No evidence reader at this host')
  const bytes = p.readEvidence(source)
  if (digest(bytes) !== source.sha256) throw Error('Evidence digest mismatch')
  mkdirSync(p.evidenceDir, { recursive: true, mode: 0o700 })
  const file = join(p.evidenceDir, source.sha256)
  if (existsSync(file) && (p.cited.has(source.sha256) || intact(file, source.sha256))) readPinned(p.evidenceDir, source.sha256)
  else writeWhole(file, bytes)
  return source.sha256
}

const intact = (file, sha256) => digest(readFileSync(file)) === sha256

/** Reread a pinned copy and verify it. Edited bytes are refused, never repaired. */
export function readPinned(dir, sha256) {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw Error('Invalid pinned evidence reference')
  let bytes
  try { bytes = readFileSync(join(dir, sha256)) } catch { throw Error('Pinned evidence missing: ' + sha256) }
  if (digest(bytes) !== sha256) throw Error('Pinned evidence changed: ' + sha256)
  return bytes
}

// ---------------------------------------------------------------- 2. registered repositories
function repository(p, name) {
  const repos = p.execution?.repositories ?? {}
  const repo = Object.hasOwn(repos, name) && repos[name]
  if (!repo || !isAbsolute(repo.path ?? '') || realpathSync(repo.path) !== repo.path) throw Error('Unregistered repository ' + name)
  return repo
}

// A worker can write the repositories it builds in, and this process may run inside a Git
// hook. So no inherited variable but PATH, no user or system config, no replacement refs, no
// grafts, no commit-graph cache, no lazy fetch and no search above the registered path. Only
// raw objects and refs of `cwd` are read, never a URL that its config could redirect.
function git(cwd, args) {
  return execFileSync('git', ['-c', 'core.commitGraph=false', '-C', cwd, ...args], { encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000,
    env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
      GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: '/dev/null', GIT_NO_LAZY_FETCH: '1', GIT_CEILING_DIRECTORIES: dirname(cwd) } }).trim()
}

function tryGit(cwd, args) {
  try { return git(cwd, args) } catch { return null }
}

function resolveCommit(p, name, sha) {
  const { path } = repository(p, name)
  if (tryGit(path, ['rev-parse', '--verify', '--end-of-options', sha + '^{commit}']) !== sha)
    throw Error('Commit not found in registered repository ' + name)
}

// ---------------------------------------------------------------- 3. authorship
// The trusted build record for the job must match the reported author exactly. The
// contributor set of each commit joins every build record that covers it. A Git
// account name, a report path or the author's own word proves nothing.
export function verifyAuthorship({ context, change: { action } }, p) {
  const recorder = requireIdentity(p, ['record'])
  const { authored, author } = action
  const builds = (p.execution?.builds ?? []).filter(build => build.job === author.job)
  if (!author.job || builds.length !== 1) throw Error('Author job has no trusted build record')
  const [build] = builds
  if (build.work !== context.subject.work || build.project !== context.subject.project) throw Error('Build record is for other work')
  if (build.actor !== author.actor || build.session !== author.session) throw Error('Author does not match its build record')
  if ((build.model ?? null) !== (author.model ?? null)) throw Error('Author model does not match its build record')
  if (build.proof !== author.source.sha256) throw Error('Author proof is not the build record proof')
  const pinned = [pinEvidence(p, author.source)]
  const contributors = {}
  for (const [name, commit] of Object.entries(authored)) {
    resolveCommit(p, name, commit)
    if (!build.commits?.[name]?.includes(commit)) throw Error('Build record does not cover commit in ' + name)
    contributors[name] = { commit, authors: coveringBuilds(p, context.subject, name, commit) }
  }
  return { recorder: issuerOf(recorder), author: { actor: author.actor, session: author.session, job: author.job,
    ...(author.model ? { model: author.model } : {}) }, contributors, pinned }
}

function coveringBuilds(p, subject, name, commit) {
  const covering = (p.execution?.builds ?? []).filter(build => build.commits?.[name]?.includes(commit))
  for (const build of covering) {
    if (!build.actor || !build.session || !build.job || build.work !== subject.work || build.project !== subject.project)
      throw Error('Incomplete or conflicting build coverage for ' + name)
  }
  return covering.map(({ actor, session, job, model }) => ({ actor, session, job, ...(model ? { model } : {}) }))
    .sort((a, b) => a.job.localeCompare(b.job))
}

// ---------------------------------------------------------------- 4. observed outcomes and decisions
const TERMINAL = ['succeeded', 'failed', 'refused']

/** Shadow observations only: the host selects the mode, an observer role reports. */
export function verifyObservation({ change }, events, origin, p) {
  if (p.execution?.mode !== 'shadow') throw Error('Observations need host-selected shadow mode')
  const observer = requireIdentity(p, ['observe'])
  const { action } = change
  if (action.requestEvent !== origin.receipt.event) throw Error('Observation names a request of another attempt')
  if (action.op === 'observe_decision') return { observer: issuerOf(observer), pinned: [pinEvidence(p, action.evidence)] }
  const requested = origin.command.change.action.targets
  if (!(requested ? Object.hasOwn(requested, action.repository) : true)) throw Error('Repository is not part of the request')
  repository(p, action.repository)
  if (events.some(e => sameResult(e, change.attempt, action.repository) && TERMINAL.includes(e.command.change.action.result.status)))
    throw Error('A result is already final for this attempt and repository')
  const pinned = [pinEvidence(p, action.result.evidence)]
  if (action.result.status === 'succeeded' && change.step === 'merge') pinned.push(verifyMerge(p, origin, action))
  return { observer: issuerOf(observer), pinned }
}

function sameResult(row, attempt, name) {
  const action = row.command?.change?.action
  return action?.op === 'observe_outcome' && action.repository === name &&
    fingerprint(row.command.change.attempt) === fingerprint(attempt)
}

// Success is the approved tree landed on the registered remote's approved destination. The ref,
// the commit, its tree and its ancestry are all read inside that remote: the repository a
// worker builds in is never asked, so its refs, objects and config cannot vouch for a merge.
function verifyMerge(p, origin, { repository: name, result }) {
  const approved = origin.command.change.action.merge[name]
  const { remote } = repository(p, name)
  if (!isAbsolute(remote ?? '') || realpathSync(remote) !== remote) throw Error('Only a registered local remote is verifiable here')
  if (tryGit(remote, ['show-ref', '--verify', '--hash', '--', approved.destination]) !== result.landed)
    throw Error('Remote destination does not hold the landed commit')
  if (tryGit(remote, ['rev-parse', '--verify', '--end-of-options', result.landed + '^{tree}']) !== approved.tree)
    throw Error('Landed tree is not the approved tree')
  if (tryGit(remote, ['merge-base', '--is-ancestor', approved.expectedBase, result.landed]) === null)
    throw Error('Landed commit does not descend from the approved base')
  return pinEvidence(p, result.remoteEvidence)
}

/** report_outcome answers exactly one live claim. No claim can be recorded before 1.5. */
export function verifyReport({ change: { action, attempt } }, events) {
  const claim = events.find(e => e.receipt.event === action.claimEvent)
  if (claim?.command?.change?.action?.op !== 'claim_dispatch' || fingerprint(claim.command.change.attempt) !== fingerprint(attempt))
    throw Error('report_outcome needs a live claim of this attempt (live claims arrive in 1.5)')
  throw Error('Live outcome writes are not enabled in this slice')
}

// ---------------------------------------------------------------- 5. tool refusals
export const isRefusal = row => {
  const action = row.command?.change?.op === 'execution' ? row.command.change.action : null
  return (action?.op === 'observe_decision' && action.verdict === 'refuse') ||
    (action?.op === 'observe_outcome' && action.result.status === 'refused')
}

/** Only an authorized non-author lead or owner clears one named refusal of the same attempt.
 * The host derives identity from the OS account and a session name, which an agent on that
 * account shares. So the workspace owner clears their own work only with an override: a
 * signature a person approved for this exact clearance. */
export function verifyRefusalClearance({ context, change }, events, origin, view, p) {
  const { override } = change.action
  const lead = requireIdentity(p, override ? ['workspace_owner'] : ['lead', 'owner'])
  const refusal = events.find(e => e.receipt.event === change.action.refusalEvent)
  if (!refusal || !isRefusal(refusal) || fingerprint(refusal.command.change.attempt) !== fingerprint(change.attempt))
    throw Error('Clearance names no tool refusal of this attempt')
  if (events.some(e => e.command?.change?.action?.op === 'clear_refusal' && e.command.change.action.refusalEvent === refusal.receipt.event))
    throw Error('Stale clearance: the refusal is already cleared')
  requireLane(lead, origin.command.change.action.lane)
  const authors = authorsAtClearance(p, context.subject, events, origin)
  const own = lead.participant === view?.participant || authors.has(lead.participant)
  if (own && !override) throw Error('Only a non-author lead or owner may clear a refusal')
  if (!override) return { clearedBy: issuerOf(lead) }
  if (!own) throw Error('An override is only for your own work')
  const signer = verifyOverride({ context, change }, origin.command.change.action.targets, events, p.now)
  return { clearedBy: issuerOf(lead), signer }
}

// Every known author of this work, from the host build list as it is now joined with the
// recorded rows. Each requested commit needs at least one of its own, so a commit nobody
// vouches for refuses. A step without commits needs at least one author for the work.
function authorsAtClearance(p, subject, events, origin) {
  const recorded = contributorsOf(events), names = authorsOf(events)
  for (const build of p.execution?.builds ?? [])
    if (build.actor && build.work === subject.work && build.project === subject.project) names.add(build.actor)
  for (const [name, commit] of Object.entries(origin.command.change.action.targets ?? {})) {
    const known = [...coveringBuilds(p, subject, name, commit), ...(recorded[name]?.[commit] ?? [])]
    if (!known.length) throw Error('Authorship is unknown for ' + commit + ' in ' + name)
    for (const { actor } of known) names.add(actor)
  }
  if (!names.size) throw Error('Authorship is unknown for this work')
  return names
}

function authorsOf(events) {
  const names = new Set()
  for (const e of events) {
    if (e.command?.change?.action?.op !== 'record_authorship') continue
    for (const { authors } of Object.values(e.detail.contributors)) for (const a of authors) names.add(a.actor)
  }
  return names
}

// ---------------------------------------------------------------- 6. read model
/** Independent histories of one work: tool refusals, outcomes, observed decisions, authorship, blocks. */
export function evidenceState(events) {
  const cleared = new Map(), state = { refusals: [], outcomes: [], decisions: [], authorship: [], blocks: [], rejectedOverrides: [] }
  for (const e of events) {
    const action = e.command?.change?.action
    if (action?.op === 'clear_refusal') cleared.set(action.refusalEvent, { event: e.receipt.event, reason: action.reason,
      by: e.detail.clearedBy.participant,
      ...(action.override ? { override: { approvedAt: action.override.approvedAt } } : {}) })
  }
  for (const e of events) {
    const { change } = e.command, action = change.op === 'execution' ? change.action : null, at = e.receipt.at
    const base = { event: e.receipt.event, attempt: change.attempt?.attempt, step: change.step }
    if (change.op === 'override_rejected') state.rejectedOverrides.push({ event: e.receipt.event, at,
      refusalEvent: change.entry.refusalEvent, by: change.entry.submitter, reason: change.entry.rejection,
      submission: change.entry.submission })
    if (change.op === 'block') state.blocks.push({ event: e.receipt.event, reason: change.reason, at })
    if (isRefusal(e)) state.refusals.push({ ...base, kind: action.op, code: action.reasonCode ?? action.result.code,
      cleared: cleared.get(e.receipt.event) ?? null })
    if (action?.op === 'observe_outcome') state.outcomes.push({ ...base, repository: action.repository,
      status: action.result.status, code: action.result.code, reason: action.result.reason, recordedAt: at })
    if (action?.op === 'observe_decision') state.decisions.push({ ...base, verdict: action.verdict, reasonCode: action.reasonCode,
      tool: action.tool, observedAt: action.observedAt, recordedAt: at })
    if (action?.op === 'record_authorship') state.authorship.push({ ...base, recorder: e.detail.recorder.participant,
      author: { actor: e.detail.author.actor, job: e.detail.author.job }, contributors: e.detail.contributors })
  }
  state.unresolved = unresolved(state.outcomes)
  return state
}

// Per attempt and repository, the latest observation; only a terminal one settles it.
function unresolved(outcomes) {
  const latest = new Map()
  for (const o of outcomes) latest.set(o.attempt + '\u0000' + o.repository, o)
  return [...latest.values()].filter(o => !TERMINAL.includes(o.status)).map(({ attempt, repository, event }) => ({ attempt, repository, event }))
}

/** 1.3 input: the verified contributor set per repository and commit, joined across records. */
export function contributorsOf(events) {
  const joined = {}
  for (const { contributors } of evidenceState(events).authorship) {
    for (const [name, { commit, authors }] of Object.entries(contributors)) {
      const slot = (joined[name] ??= {})[commit] ??= new Map()
      for (const a of authors) slot.set(fingerprint(a), a)
    }
  }
  return Object.fromEntries(Object.entries(joined).map(([name, commits]) =>
    [name, Object.fromEntries(Object.entries(commits).map(([c, m]) => [c, [...m.values()]]))]))
}
