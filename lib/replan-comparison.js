// Compare two trusted, read-only G1 readings. The host verifies the source,
// evidence, plan journal and any separate release events before calling here.
// A comparison carries no permission to write or start work.

// === 1. Imports ===
import { compileInternal, fingerprint } from './work-contracts.js'
import { checkPreview } from './replan-contract.js'
import './roadmap-reader/plan-contract.js'
import { identityKey as key, planSelection } from './roadmap-reader/plan-projection.js'

// === 2. Input contract ===
const definition = name => ({ $ref: 'urn:compose:replan:1#/definitions/' + name })
const list = items => ({ type: 'array', items })
const exact = (properties, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false })
const text = { type: 'string', pattern: '\\S' }
const owner = exact({ workspace: text, project: text, complete: { type: 'boolean' } })
const release = exact({ protection: { enum: ['human-stop', 'release-hold', 'pending-result', 'live-claim'] }, evidence: definition('evidence') })
const item = exact({
  work: definition('work'), state: { enum: ['placed', 'complete', 'running', 'held', 'blocked', 'unavailable'] },
  wave: { type: ['integer', 'null'], minimum: 1 },
  protections: { $ref: 'urn:compose:replan:1#/definitions/delta/properties/protections' },
  evidence: definition('references'), decision: definition('evidence'), releases: list(release),
  obligations: true, inputs: true, outputs: true, claims: true, stops: true,
}, ['work', 'state', 'wave'])
const side = exact({
  target: definition('work'), graph: { $ref: 'urn:compose:planning-graph:1' }, owners: list(owner), items: list(item),
  forecast: { type: 'object', required: ['at'], properties: { at: { type: 'string', format: 'date-time' } } },
}, ['graph', 'owners', 'items', 'forecast'])
const check = compileInternal({
  $id: 'urn:compose:replan:comparison:1',
  ...exact({ scope: definition('scope'), before: { anyOf: [side, { type: 'null' }] }, after: side,
    filings: definition('references') }, ['scope', 'before', 'after']),
})
const project = ({ workspace, project }) => JSON.stringify([workspace, project])
const byRef = ref => JSON.stringify([ref.locator, ref.sha256])
const byEdge = edge => JSON.stringify([key(edge.consumer), key(edge.prerequisite)])
const stop = name => name === 'human-stop' || name === 'release-hold'
const absent = Object.freeze({ state: 'absent', wave: null })
const unavailable = Object.freeze({ state: 'unavailable', wave: null })

// === 3. Public API ===
// Bind immutable evidence to the exact selection reviewed, including both source revisions.
export function compareReplan(input) {
  // 1. Validate the host reading and walk each target independently.
  const { scope, before, after, filings, pins } = prepare(input)
  // 2. Keep the full union, including work outside the proposed waves.
  const deltas = changes(before, after)
  const preview = { kind: 'preview', scope, filings, items: deltas }
  for (const [name, value] of Object.entries(pins)) {
    const sha256 = fingerprint(value)
    preview[name] = { locator: 'replan/' + name + '/' + sha256, sha256 }
  }
  // 3. Fingerprint the canonical payload excluding the digest itself.
  return checkPreview({ ...preview, digest: fingerprint(preview) })
}

// The host can retain the exact three values referenced by compareReplan.
export function replanEvidence(input) {
  return prepare(input).pins
}

// === 4. Canonical source evidence ===
// A true initial comparison binds the empty journal prefix. Missing history is never a new plan.
function prepare(input) {
  const { scope, before, after, filings = [] } = check(copyFacts(input))
  const empty = fingerprint({ planId: scope.planId, records: [] })
  if ((before === null) !== (scope.baseVersion === 0) || (scope.baseVersion === 0) !== (scope.baseDigest === empty))
    throw Error('Expected the reviewed plan base and its matching history.')
  if (after.graph.revision !== scope.sourceRevision || key(after.target ?? scope.target) !== key(scope.target))
    throw Error('The proposed target or source changed.')
  const prior = before && selection(before, scope.target)
  const next = selection(after, scope.target)
  const pins = {}
  for (const name of ['graph', 'forecast', 'constraints'])
    pins[name] = { before: prior?.[name] ?? null, after: next[name] }
  return { scope, before: prior, after: next, filings: ordered(filings, byRef), pins }
}

// Only plain JSON can be pinned. Do not let serialization silently drop or change a fact.
function copyFacts(input) {
  const json = JSON.stringify(input, function (name, value) {
    const source = this[name]
    if (source !== value || value === undefined || typeof value === 'function' || typeof value === 'symbol' ||
        (typeof value === 'number' && !Number.isFinite(value)) ||
        (value && typeof value === 'object' && !Array.isArray(value) &&
          ![null, Object.prototype].includes(Object.getPrototypeOf(value)))) throw Error('Expected JSON facts.')
    return value
  })
  return JSON.parse(json)
}

// Unordered sets use byte-stable tuple order. Never reorder paths, output examples or other opaque inputs.
function ordered(values, identify) {
  const rows = new Map()
  for (const value of values) {
    const id = identify(value)
    if (rows.has(id)) throw Error('Duplicate comparison record: ' + id)
    rows.set(id, value)
  }
  return [...rows.keys()].sort().map(id => rows.get(id))
}

// Placement, explicitly recorded protections and proof stay separate from scheduling assumptions.
function normalized(row) {
  if ((row.state === 'placed') !== (row.wave !== null)) throw Error('Only placed work can have a wave.')
  const protections = new Set(row.protections)
  if (row.state === 'complete') protections.add('completed-evidence')
  if (row.state === 'running') protections.add('live-claim')
  return { ...row, protections: [...protections].sort(), evidence: ordered(row.evidence ?? [], byRef),
    releases: ordered(row.releases ?? [], action => action.protection) }
}

// Only agreed hard edges enter the live walk. An unresolved endpoint is a diagnostic, never a fulfilled input.
function selection(source, fallback) {
  const { graph, target = fallback, owners, items, forecast } = source
  const complete = new Set(owners.filter(owner => owner.complete).map(project))
  const records = ordered(graph.records, row => key(row.id))
  const edges = ordered(graph.edges, byEdge)
  const problems = ordered(graph.problems, fingerprint)
  const members = new Map(ordered(items, row => key(row.work)).map(row => [key(row.work), normalized(row)]))
  const ids = new Map(records.map(row => [key(row.id), row.id]))
  const needs = new Map(), invalid = new Set(), blocked = new Set()
  for (const edge of edges) {
    if (edge.disposition !== 'accepted' || edge.strength !== 'hard') continue
    if (!ids.has(key(edge.consumer)) || !ids.has(key(edge.prerequisite))) throw Error('Unknown hard link endpoint.')
    append(needs, key(edge.consumer), edge)
  }
  for (const { kind, path } of problems) {
    if (kind === 'cycle') for (const id of path) blocked.add(key(id))
    else if ((kind === 'missing' || kind === 'unavailable') && path.length > 1) {
      const [consumer, prerequisite] = path
      append(needs, key(consumer), { consumer, prerequisite, kind })
      invalid.add(key(prerequisite))
      ids.set(key(prerequisite), prerequisite)
    } else invalid.add(key(path[0]))
  }
  ids.set(key(target), target)
  const selected = planSelection([key(target)], id => needs.get(id)?.map(edge => key(edge.prerequisite)),
    id => members.get(id)?.state === 'complete' && !invalid.has(id))
  const products = new Map(records.map(row => [key(row.id), row.product]))
  for (const id of selected) {
    if (!products.has(id) || !members.has(id) || members.get(id).state === 'unavailable' ||
        !complete.has(project(ids.get(id)))) invalid.add(id)
  }
  return { graph: { ...graph, target, owners: ordered(owners, project), records, edges, problems },
    forecast, constraints: [...members.values()], selected, needs, complete, invalid, blocked, ids, members, products }
}

// === 5. Decision comparison ===
// Carry dependency impact through both graphs, even when a link was removed or a consumer is off the schedule.
function changes(before, after) {
  // 1. An unreadable node can hide prerequisites that were visible in the other reading.
  if (before) {
    preserveUnknowns(before, after)
    preserveUnknowns(after, before)
  }
  const all = new Set([...(before?.selected ?? []), ...after.selected])
  const consumers = new Map(), proposed = new Map(), changed = new Set(), blocked = new Set()
  const rows = new Map()
  for (const id of [...all].sort()) {
    const work = after.ids.get(id) ?? before.ids.get(id)
    const prior = position(before, work)
    const next = position(after, work)
    const delta = compareItem(work, prior, next)
    rows.set(id, delta)
    if (affected(prior, next, delta)) changed.add(id)
    for (const entry of [prior, next]) {
      for (const edge of entry.needs) append(consumers, key(edge.prerequisite), id)
    }
    for (const edge of next.needs) append(proposed, key(edge.prerequisite), id)
    if (['held', 'blocked', 'unavailable'].includes(delta.after.state)) blocked.add(id)
  }
  // 2. Review follows consumers on both sides. Placement follows only proposed links.
  for (const id of changed) {
    const delta = rows.get(id)
    if (delta.decision === 'keep') delta.decision = 'review'
    for (const consumer of consumers.get(id) ?? []) changed.add(consumer)
  }
  for (const id of blocked) {
    for (const consumer of proposed.get(id) ?? []) {
      const delta = rows.get(consumer)
      if (delta?.after.state !== 'placed') continue
      delta.after = { state: 'blocked', wave: null }
      blocked.add(consumer)
    }
  }
  return [...rows.values()]
}

// Unknown intermediate owners cannot disprove a dependency on an otherwise readable owner.
function preserveUnknowns(side, other) {
  const unresolved = new Set([...side.selected].filter(id => side.invalid.has(id)))
  for (const id of unresolved) {
    for (const edge of other.needs.get(id) ?? []) {
      const parent = key(edge.prerequisite)
      if (!side.selected.has(parent) && other.selected.has(parent)) {
        side.invalid.add(parent)
        unresolved.add(parent)
      }
    }
  }
}

// Only an owner with a complete reading can confirm omission from a selection.
function position(side, work) {
  const id = key(work)
  if (!side?.selected.has(id))
    return { placement: !side || (side.complete.has(project(work)) && !side.invalid.has(id)) ? absent : unavailable, needs: [] }
  const row = side.members.get(id)
  const placement = side.invalid.has(id) ? unavailable
    : side.blocked.has(id) && row.state === 'placed' ? { state: 'blocked', wave: null }
      : { state: row.state, wave: row.wave }
  const needs = row?.state === 'complete' ? [] : side.needs.get(id) ?? []
  return { row, placement, needs, product: side.products.get(id) }
}

// A separate recorded clearance is required for each stop. A proposed schedule cannot clear one.
function compareItem(work, prior, next) {
  const before = prior.placement
  let after = next.placement
  const was = prior.row, now = next.row
  const released = new Set(now?.releases.map(action => action.protection))
  for (const protection of released) {
    if (!was?.protections.includes(protection) || now.protections.includes(protection))
      throw Error('Release does not match a prior stop.')
  }
  const retained = was?.protections.filter(name => !released.has(name)) ?? []
  const protections = [...new Set([...retained, ...(now?.protections ?? [])])].sort()
  if (after.state === 'placed') {
    const held = protections.some(stop) || (before.state === 'held' && !released.size)
    if (held || protections.includes('pending-result')) after = { state: 'held', wave: null }
    else if (protections.includes('live-claim')) after = { state: 'running', wave: null }
    else if (protections.includes('completed-evidence')) after = { state: 'complete', wave: null }
  }
  const membership = [before.state, after.state].includes('unavailable') ? 'unconfirmed'
    : before.state === 'absent' ? 'added' : after.state === 'absent' ? 'removed' : 'retained'
  const evidence = new Map()
  for (const row of [was, now]) {
    if (!row) continue
    for (const ref of [...row.evidence, row.decision, ...row.releases.map(action => action.evidence)])
      if (ref) evidence.set(byRef(ref), ref)
  }
  return { work, before, after, membership, protections, decision: was?.decision ? 'keep' : 'none',
    evidence: ordered(evidence.values(), byRef) }
}

// Delays, wave numbers and machine limits do not revise the requirements or the approval evidence.
function affected(prior, next, delta) {
  if (delta.membership !== 'retained') return true
  const facts = ({ row, needs, product }) => {
    const { wave, state, ...rest } = row
    return { ...rest, needs, product, held: state === 'held' }
  }
  if (delta.protections.includes('completed-evidence') && !next.row.evidence.length) return true
  if (delta.protections.includes('live-claim') && !next.row.claims && !next.row.evidence.length) return true
  return fingerprint(facts(prior)) !== fingerprint(facts(next))
}

// Build adjacency lists without relying on display order.
function append(index, id, value) {
  if (!index.has(id)) index.set(id, [])
  index.get(id).push(value)
}
