// COMP-WORK-CONTROL-1 1.2. Human stops and their clearances.
// The index is rebuilt from the whole workspace journal on every read, never cached:
// stop events minus authorized clearances. Workspace stops live on one host-reserved
// control subject per workspace, so they survive project switches and keep their own
// version and idempotency scope. No stop is ever inferred from wording.
import { fingerprint } from './work-contracts.js'

// ---------------------------------------------------------------- 1. the control subject
// ':' is not a valid project name (work-scope validName), so no registered project can claim it.
export const CONTROL_PROJECT = 'compose:workspace'
export const CONTROL_WORK = 'compose:controls'
export const controlSubject = workspace => ({ workspace, project: CONTROL_PROJECT, work: CONTROL_WORK })
export const isControlSubject = subject => subject?.project === CONTROL_PROJECT
export const isControl = change => change?.op === 'stop' || change?.op === 'clear_stop'

/** Canonical scope: set order only. Nothing else is rewritten. */
export function normalizeScope(scope) {
  const out = { ...scope }
  if (out.repositories) out.repositories = [...out.repositories].sort()
  return out
}
const scopeKey = scope => fingerprint(normalizeScope(scope))

// ---------------------------------------------------------------- 2. the index
/** Every stop of the workspace journal, with its clearance when one was recorded. */
export function stopIndex(rows) {
  const stops = new Map()
  for (const row of rows) {
    const change = row.command?.change
    if (!isControl(change)) continue
    if (change.op === 'stop') {
      stops.set(row.receipt.event, { event: row.receipt.event, subject: row.receipt.subject,
        scope: normalizeScope(change.scope), reason: change.reason, issuer: row.detail.issuer,
        at: row.receipt.at, cleared: null })
    } else {
      stops.get(change.stopEvent).cleared = { event: row.receipt.event, reason: change.reason, by: row.detail.clearedBy }
    }
  }
  return stops
}

export const activeStops = rows => [...stopIndex(rows).values()].filter(stop => !stop.cleared)

// A value the caller did not supply is unknown, and an unknown value is covered: a stop
// that might apply holds. Filters intersect; a repository list matches any listed member.
const differs = (filter, value) => filter !== undefined && value !== undefined && filter !== value
export function stopMatches(scope, target) {
  if (scope.work) {
    if (fingerprint(scope.work) !== fingerprint(target.subject)) return false
  } else if (scope.workspace !== target.subject.workspace || differs(scope.lane, target.lane) ||
      differs(scope.class, target.class)) return false
  if (differs(scope.step, target.step)) return false
  if (scope.repositories && target.repositories && !scope.repositories.some(r => target.repositories.includes(r))) return false
  return true
}

/** The locked stop check 1.5 runs before every dispatch: active stops matching one action. */
export function matchingStops(rows, target) {
  return activeStops(rows).filter(stop => stopMatches(stop.scope, target)).map(publicStop)
}

// Only the metadata a caller of this work needs: never the issuer's session.
function publicStop({ event, scope, reason, issuer, at }) {
  return { event, scope, reason, issuer: { project: issuer.project, participant: issuer.participant }, at }
}

/** What an execution request touches, for matching. Unknown repositories stay unknown. */
export function targetOf(row) {
  const { change } = row.command
  return { subject: row.receipt.subject, step: change.step, lane: change.action.lane, class: change.action.class,
    repositories: change.action.targets ? Object.keys(change.action.targets) : undefined }
}

// ---------------------------------------------------------------- 3. live checks
/** Inside the writer lock, on the full journal. Returns the row detail to persist. */
export function checkControl({ context, change }, all, p, identity) {
  checkScope(change.scope, context.subject, p)
  if (change.op === 'stop') {
    authorizeStop(identity, change.scope)
    return { issuer: issuerOf(identity) }
  }
  const stop = stopIndex(all).get(change.stopEvent)
  if (!stop || fingerprint(stop.subject) !== fingerprint(context.subject)) throw Error('Clearance names no stop in this scope')
  if (stop.cleared) throw Error('Stale clearance: the stop is already cleared')
  if (scopeKey(stop.scope) !== scopeKey(change.scope)) throw Error('Clearance scope differs from the stop')
  authorizeClear(identity, stop)
  return { clearedBy: issuerOf(identity) }
}

function checkScope(scope, subject, p) {
  if (scope.work) {
    if (fingerprint(scope.work) !== fingerprint(subject) || subject.project !== p.project)
      throw Error('A work stop must name its own work subject')
  } else {
    if (scope.workspace !== p.workspace || fingerprint(subject) !== fingerprint(controlSubject(p.workspace)))
      throw Error('Workspace stops live on the workspace control record')
    if (scope.lane !== undefined && !p.execution?.lanes?.includes(scope.lane)) throw Error('Unknown lane in stop scope')
  }
  for (const name of scope.repositories ?? [])
    if (!Object.hasOwn(p.execution?.repositories ?? {}, name)) throw Error('Unknown or out-of-scope repository ' + name)
}

const has = (identity, roles) => roles.some(role => identity.roles.includes(role))
const WORKSPACE_ROLES = ['workspace_stop', 'workspace_owner']

// A workspace stop needs authority for the whole selected scope: a lane-limited
// authority may stop only a lane it holds.
function authorizeStop(identity, scope) {
  if (scope.work) {
    if (!has(identity, ['stop', 'owner', ...WORKSPACE_ROLES])) throw Error('Stop role required')
    return
  }
  if (!has(identity, WORKSPACE_ROLES)) throw Error('Workspace stop role required')
  requireLane(identity, scope.lane)
}

/** A lane-limited authority acts only in a lane it holds. No lane means every lane. */
export function requireLane(identity, lane) {
  if (identity.lanes && !identity.lanes.includes(lane)) throw Error('Stop authority does not cover this scope')
}

// The issuer, or an authenticated owner of the whole scope, with the same scope check as
// issuing it. A work stop holds in every lane, so a lane-limited owner cannot lift one that
// someone else issued. A lead, a reviewer, an executor or a re-evaluation never clears a stop.
function authorizeClear(identity, stop) {
  const issuer = stop.issuer.project === identity.project && stop.issuer.participant === identity.participant
  const owner = identity.roles.includes('workspace_owner') ||
    (stop.scope.work && identity.roles.includes('owner') && stop.scope.work.project === identity.project)
  if (!issuer && !owner) throw Error('Only the issuer or an authenticated owner may clear this stop')
  authorizeStop(identity, stop.scope)
  if (!issuer) requireLane(identity, stop.scope.lane)
}

export function issuerOf({ project, participant, session, routeRevision }) {
  return { project, participant, session, routeRevision }
}

// ---------------------------------------------------------------- 4. replay rules
/** Same structural rules at append and on replay. Authority is checked live only. */
export function controlReplay() {
  const stops = new Map()
  return row => {
    const { change } = row.command, subject = fingerprint(row.receipt.subject)
    if (change.op === 'stop') {
      const home = change.scope.work ?? controlSubject(change.scope.workspace)
      if (fingerprint(home) !== subject) throw Error('Stop is not on its own subject')
      if (!validIssuer(row.detail?.issuer)) throw Error('Stop without an issuer')
      stops.set(row.receipt.event, { subject, scope: scopeKey(change.scope), cleared: false })
      return
    }
    const stop = stops.get(change.stopEvent)
    if (!stop || stop.subject !== subject || stop.cleared || stop.scope !== scopeKey(change.scope))
      throw Error('Clearance does not name an active stop with its exact scope')
    if (!validIssuer(row.detail?.clearedBy)) throw Error('Clearance without a clearer')
    stop.cleared = true
  }
}

const validIssuer = who => Boolean(who && typeof who.project === 'string' && typeof who.participant === 'string')
