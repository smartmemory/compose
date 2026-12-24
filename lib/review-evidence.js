// COMP-ROOM-REVIEW 061, 101, B-VA. What is under review and what landed, for a person to read.
// Built from the private work journal, the host's own settings and Git each time it is asked. It
// stores nothing and decides nothing: a value nobody recorded stays null, and a commit Git does
// not confirm says so. A new set of commits is a new version. Asking again for the same commits
// is another attempt at the same version.
import { fingerprint } from './work-contracts.js'
import { readPinned } from './work-execution-evidence.js'
import { dispatchState } from './work-execution-claims.js'
import { isRequest } from './work-execution-records.js'
import { changeContributors, reviewFacts } from './work-execution-review.js'
import { actionOf, RANK, reviewHistory, same } from './work-execution-review-rules.js'
import { repository, resolveCommit, tryGit } from './work-execution-targets.js'

const FILE_LIMIT = 300, WORDS_LIMIT = 300
const attempted = fn => { try { return fn() } catch { return null } }

// ---------------------------------------------------------------- 1. versions
/** The versions handed in for landing, oldest first, each with the attempts made for it. */
export function versionsOf(events) {
  const versions = new Map(), states = new Map(dispatchState(events).attempts.map(a => [a.attempt, a]))
  let current = null
  for (const event of events) {
    const { action, step } = event.command.change
    if (!isRequest(event) || step !== 'merge' || !action.targets || !action.merge) continue
    const key = fingerprint(action.targets)
    if (!versions.has(key)) versions.set(key, { number: versions.size + 1, targets: action.targets, attempts: [] })
    current = versions.get(key)
    current.attempts.push({ event, number: current.attempts.length + 1, state: states.get(event.issuedAttempt.attempt) })
  }
  return { versions: [...versions.values()], current }
}

// ---------------------------------------------------------------- 2. Git
const CHANGES = { A: 'added', M: 'changed', D: 'deleted', R: 'renamed', C: 'copied', T: 'changed' }

function changedFiles(path, from, to) {
  const out = tryGit(path, ['diff', '--name-status', '-z', '-M', '--no-ext-diff', from, to, '--'])
  if (out === null) return null
  const parts = out.split('\0').filter(Boolean), rows = []
  while (parts.length) {
    const letter = parts.shift()[0], moved = letter === 'R' || letter === 'C', first = parts.shift()
    rows.push({ change: CHANGES[letter] ?? 'changed', path: moved ? parts.shift() : first, ...(moved ? { from: first } : {}) })
  }
  return { total: rows.length, rows: rows.slice(0, FILE_LIMIT) }
}

const confirmed = (p, name, commit) => attempted(() => { resolveCommit(p, name, commit); return true }) ?? false

/** Commits on a local branch that build on the head and were not handed in as another version. */
function newerThan(p, name, head, handedIn) {
  const { path } = repository(p, name)
  const tips = tryGit(path, ['for-each-ref', '--contains', head, '--format=%(objectname) %(refname:short)', 'refs/heads'])
  const newer = (tips ?? '').split('\n').filter(Boolean).map(line => line.split(' ')).find(([commit]) => !handedIn.has(commit))
  return newer ? { commit: newer[0], branch: newer[1], commits: Number(tryGit(path, ['rev-list', '--count', head + '..' + newer[0]])) || null } : null
}

function repositoriesOf(p, { targets, attempts }, versions) {
  const { merge } = attempts.at(-1).event.command.change.action
  return Object.keys(targets).sort().map(name => {
    const base = { commit: merge[name].expectedBase, verified: confirmed(p, name, merge[name].expectedBase) }
    const head = { commit: targets[name], verified: confirmed(p, name, targets[name]) }
    const both = base.verified && head.verified
    return { name, base, head, files: both ? changedFiles(repository(p, name).path, base.commit, head.commit) : null,
      newer: head.verified ? attempted(() => newerThan(p, name, head.commit, new Set(versions.map(v => v.targets[name])))) : null }
  })
}

/** Every author of the commits of this version, or null when one of them is not on record. */
function authorsOf(p, events, { targets, attempts }) {
  const { event } = attempts.at(-1), { merge } = event.command.change.action
  const known = attempted(() => changeContributors(p, event.receipt.subject, events, { targets, merge }))
  if (!known) return null
  return [...new Set(Object.values(known).flatMap(commits => Object.values(commits).flat()).map(a => a.actor))].sort()
}

// ---------------------------------------------------------------- 3. reviews
/** The line of the reviewer's own report that names a finding. The journal keeps only its name and severity. */
function wordsOf(p, report, id) {
  const text = attempted(() => readPinned(p.evidenceDir, report).toString('utf8'))
  const line = text?.split('\n').find(row => row.split(/[^\w.-]+/u).some(word => word.replace(/\.+$/, '') === id))
  return line ? line.replace(/^[\s#>*-]+/, '').trim().slice(0, WORDS_LIMIT) : null
}

const bySeverity = (a, b) => RANK[b.severity] - RANK[a.severity] || a.id.localeCompare(b.id)

/** Every recorded review with the version it was made for. A review never moves to a newer version by itself. */
function reviewsFor(p, events, versions, current, facts) {
  const { reviews, acceptances } = reviewHistory(events)
  return reviews.map(r => {
    const live = facts?.reviews.find(f => f.event === r.event)
    const taken = new Set(live ? live.accepted.map(i => i.id)
      : acceptances.filter(a => a.op === 'accept_findings' && a.reviewEvent === r.event).flatMap(a => a.findings))
    return { by: r.reviewer.participant, model: r.reviewer.model ?? null, at: r.at, verdict: r.verdict, commits: r.reviewed,
      version: versions.find(v => same(v.targets, r.reviewed))?.number ?? null,
      covers: Boolean(live?.basis) && !live.superseded, basis: live?.basis ?? null, replaced: live?.superseded ?? false,
      current: same(r.reviewed, current.targets), rejected: r.rejected !== null,
      findings: r.findings.items.map(({ id, severity }) => ({ id, severity, state: taken.has(id) ? 'accepted' : 'open',
        words: wordsOf(p, r.report, id) })).sort(bySeverity) }
  }).reverse()
}

// ---------------------------------------------------------------- 4. landing
const reportsOn = (events, attempt) => events.filter(e => actionOf(e)?.op === 'observe_outcome' && e.command.change.attempt.attempt === attempt)
  .map(e => ({ repository: actionOf(e).repository, state: actionOf(e).result.status, at: e.receipt.at }))

/** Each attempt with what became of it. `reported` is another tool's word, which confirms nothing. */
function attemptsOf(events, { attempts }) {
  const { claims } = dispatchState(events)
  return attempts.map(({ event, number, state }) => ({ number, at: event.receipt.at, by: event.receipt.actor, state: state?.state ?? null,
    repositories: Object.entries(state?.repositories ?? {}).map(([name, status]) => {
      const claim = claims.find(c => c.attempt === state.attempt && c.repository === name)
      return { name, state: status, branch: state.branches[name], commit: claim?.landed ?? null, at: claim?.results.at(-1)?.at ?? claim?.claimedAt ?? null }
    }), reported: reportsOn(events, event.issuedAttempt.attempt) }))
}

const landingOf = attempts => attempts.findLast(a => ['landed', 'pushed', 'partial'].includes(a.state)) ?? attempts.at(-1)

// ---------------------------------------------------------------- 5. one work
const HOST_CHECKS = { merged_tests: 'Tests on the merged code', local_pass: 'Local test run', tool_failure: 'Landing tool' }

function hostChecks(p, { targets, attempts }) {
  const { work, project } = attempts.at(-1).event.receipt.subject
  return (p.execution?.checks ?? []).filter(c => c.work === work && c.project === project && same(c.targets ?? null, targets))
    .map(c => ({ name: HOST_CHECKS[c.kind] ?? c.kind, kind: c.kind, passed: c.status === 'passed', at: null }))
}

function describe(p, events, version, versions) {
  const attempts = attemptsOf(events, version), landing = landingOf(attempts)
  return { number: version.number, commits: version.targets, handedInAt: attempts[0].at, repositories: repositoriesOf(p, version, versions),
    authors: authorsOf(p, events, version), tests: hostChecks(p, version), attempts,
    landing: { state: landing.state, repositories: landing.repositories } }
}

/** The work under review. `numbers` asks for named versions with their full evidence, otherwise the current one. */
export function reviewEvidence(events, host, { numbers } = {}) {
  const p = { ...host, seen: new Map() }, { versions, current } = versionsOf(events)
  if (!current) return { current: null, versions: [], details: [], reviews: [], holds: [] }
  const facts = reviewFacts(events, current.attempts.at(-1).event, p)
  const wanted = numbers ? versions.filter(v => numbers.includes(v.number)) : [current]
  return { current: current.number, versions: versions.map(v => ({ number: v.number, commits: v.targets, handedInAt: v.attempts[0].event.receipt.at })),
    details: wanted.map(v => describe(p, events, v, versions)), reviews: reviewsFor(p, events, versions, current, facts),
    holds: [...new Set(facts.holds.map(h => h.code))] }
}

/** The files that differ between the heads of two versions, per repository both of them name. */
export function filesBetween(host, from, to) {
  const p = { ...host, seen: new Map() }
  return [...new Set([...Object.keys(from), ...Object.keys(to)])].sort().map(name => {
    const known = from[name] && to[name] && confirmed(p, name, from[name]) && confirmed(p, name, to[name])
    return { name, files: known ? changedFiles(repository(p, name).path, from[name], to[name]) : null }
  })
}
