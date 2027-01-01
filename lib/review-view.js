// COMP-ROOM-REVIEW 061, 101, B-VA. The answer the review room shows, for one feature or for all open work.
// Joins the review evidence of the work journal (review-evidence.js) with what the project records about its own
// tests: the declared flows and their runs, the completion records and the configured test command. Read only.
import { openLocalWork } from './work-control-host.js'
import { getCompletions } from './completion-writer.js'
import { enrolledFeatures, recordIn, sharedName } from './roadmap-reader/enrolled-feature.js'
import { loadVerifyConfig, readRuns, selectFlows } from './verify-flows.js'
import { RANK } from './work-execution-review-rules.js'
import { guardTestCommand } from '../server/lifecycle-guard.js'

const LIST_LIMIT = 30, LANDED = ['landed', 'pushed']

// ---------------------------------------------------------------- 1. names of a feature
/**
 * Every name this feature has had, so work filed under an earlier one is still found. The journal is about one project: the
 * items of another project are not in it, and a short name that several projects have is refused.
 */
function namesOf(root, featureCode, own) {
  const roadmap = enrolledFeatures(root), projects = roadmap.shared.get(featureCode)
  if (projects) throw Object.assign(Error(sharedName(featureCode, projects)), { code: 'SHARED_FEATURE_NAME', projects })
  const [code, project] = featureCode.split(':').reverse()
  if (project && project !== own) return new Set()
  const record = recordIn(roadmap, own, code)
  return new Set([code, record?.code, ...(record?.aliases ?? [])].filter(Boolean))
}

// ---------------------------------------------------------------- 2. tests of one version
const headsOf = detail => detail.repositories.map(r => r.head.commit)
const isHead = (heads, sha) => typeof sha === 'string' && heads.includes(sha.toLowerCase())

function completionsOf(root, code, own) {
  const roadmap = enrolledFeatures(root), record = recordIn(roadmap, own, code)
  if (record?.completions) return record.completions
  const others = roadmap.shared.get(code)
  if (others || roadmap.fault || (!record && roadmap.byCode.has(code))) {
    // The feature folder of that name may be the one of another project.
    if (!record) console.warn('[review] completions left out:', others ? sharedName(code, others) : roadmap.fault ?? `${code} is in the roadmap, but not as an item of ${own}`)
    return []
  }
  return getCompletions(root, { feature_code: code, limit: 500 }).completions
}

const runsOn = (root, codes, heads) => [...codes, undefined].flatMap(code => readRuns(root, code)).filter(run => isHead(heads, run.commit_sha))

/** What ran against exactly these commits. The newest result of a flow is the one that counts. */
const testsOf = (root, codes, detail, own) => [...ranOn(root, codes, detail), ...reportedOn(root, codes, detail, own)]

function ranOn(root, codes, detail) {
  return [...detail.tests, ...new Map(everyRun(root, codes, headsOf(detail)).map(run => [run.name, run])).values()]
}

/** Every run on these commits, the oldest first. The release record keeps a failed one beside a later pass. */
function everyRun(root, codes, heads) {
  return runsOn(root, codes, heads).sort((a, b) => String(a.started_at).localeCompare(String(b.started_at)))
    .map(run => ({ name: run.id, kind: 'flow', passed: run.verdict === 'PASS', at: run.started_at ?? null }))
}

/** What a completion record says about the project's tests. Nobody ran them again. */
function reportedOn(root, codes, detail, own) {
  const heads = headsOf(detail)
  return codes.flatMap(code => completionsOf(root, code, own)).filter(c => isHead(heads, c.commit_sha) && typeof c.tests_pass === 'boolean')
    .map(c => ({ name: 'Project tests', kind: 'project_tests', passed: c.tests_pass, at: c.recorded_at ?? null })).slice(-1)
}

/** The tests this project requires for these files, by name. An empty list means it declares none. */
function requiredTests(root, detail) {
  const flows = loadVerifyConfig(root)?.flows ?? [], lists = detail.repositories.map(r => r.files)
  const files = lists.every(f => f && f.total === f.rows.length) ? lists.flatMap(f => f.rows.flatMap(row => [row.path, row.from].filter(Boolean))) : null
  return [...selectFlows(flows, files).flows.map(flow => ({ name: flow.id, kind: 'flow' })),
    ...(guardTestCommand(root) ? [{ name: 'Project tests', kind: 'project_tests' }] : [])]
}

// ---------------------------------------------------------------- 3. what is still missing, by name
const HOLDS = {
  review_missing: ['Independent review', 'No review covers exactly this version yet.'],
  findings_open: ['Answer to the open findings', 'Findings of the review are still open.'],
  changes_requested: ['Changes the reviewer asked for', 'The reviewer asked for changes to this version.'],
  review_rejected: ['A valid review', 'A review was handed in, but failed its checks.'],
  review_unproven: ['Proof of the review', 'The reviewed commits or the report cannot be confirmed any more.'],
  policy_unavailable: ['Review rules', 'The review rules of this project cannot be read.'],
  targets_unproven: ['Proof of the commits', 'Git does not confirm the commits as they were handed in.'],
  base_moved: ['Current base', 'The branch it should land on has moved since.'],
  authorship_unknown: ['Known author', 'It is not on record who wrote every commit.'],
}
const PROVES_PROJECT_TESTS = ['project_tests', 'merged_tests', 'local_pass']

function missingOf(evidence, required, tests) {
  const holds = evidence.holds.map(code => {
    const [name, reason] = HOLDS[code] ?? ['Another condition', 'This version is held for a reason this view does not know.']
    const older = code === 'review_missing' && evidence.reviews.some(r => !r.current && !r.rejected)
    return { code, name, reason: older ? 'The recorded review is about an older version, not this one.' : reason }
  })
  const passed = test => tests.some(t => t.passed && (test.kind === 'flow' ? t.kind === 'flow' && t.name === test.name : PROVES_PROJECT_TESTS.includes(t.kind)))
  return [...holds, ...required.filter(test => !passed(test)).map(test => {
    const failed = tests.some(t => t.kind === test.kind && t.name === test.name && !t.passed)
    return { code: 'test_missing', name: test.name, reason: failed ? 'It ran on this version and failed.' : 'No passing run is recorded for this version.' }
  })]
}

// ---------------------------------------------------------------- 4. one work
function itemOf(root, { work, description, features, evidence }, own) {
  const { current, versions, reviews, details } = evidence
  const [detail] = details.filter(d => d.number === current)
  const base = { work, title: description, features, current, versions, reviews }
  if (!detail) return { ...base, version: null, requiredTests: null, missing: [], landed: false, severity: null }
  const tests = testsOf(root, features, detail, own), landed = LANDED.includes(detail.landing.state)
  let required = null
  try { required = requiredTests(root, detail) } catch (error) { console.warn('[review] required tests unreadable:', error.message) }
  const open = reviews.filter(r => !r.rejected && !r.replaced && (r.current || r.covers)).flatMap(r => r.findings).filter(f => f.state === 'open')
  // What holds a landing says nothing any more once it landed. A required test without a passing run still does.
  const missing = missingOf(landed ? { ...evidence, holds: [] } : evidence, required ?? [], tests)
  if (required === null && !landed) missing.push({ code: 'tests_unreadable', name: 'List of required tests', reason: 'It cannot be read, so nobody can say which tests are missing.' })
  return { ...base, version: { ...detail, tests }, requiredTests: required?.map(t => t.name) ?? null, missing, landed,
    severity: open.reduce((top, f) => RANK[f.severity] > RANK[top ?? 'none'] ? f.severity : top, null) }
}

const newest = item => item.version?.attempts.at(-1).at ?? ''
/** Open work before landed work, then the most severe open finding, then the newest. */
const mostUrgent = (a, b) => a.landed - b.landed || RANK[b.severity ?? 'none'] - RANK[a.severity ?? 'none'] || newest(b).localeCompare(newest(a))

// ---------------------------------------------------------------- 5. answers
function openWork(root, workspace) {
  const work = openLocalWork(root, { system: true })
  if (work && workspace && work.workspace !== workspace) throw Object.assign(Error('Workspace changed'), { code: 'WORKSPACE_CHANGED' })
  return work
}

/** `recorded: false` means that this project keeps no work record, so nothing is known. It does not mean nothing changed. */
export function readReviews(root, { featureCode, workspace } = {}) {
  const work = openWork(root, workspace)
  if (!work) return { recorded: false, items: [], more: 0 }
  const names = featureCode ? namesOf(root, featureCode, work.roadmapProject) : null
  const items = work.reviewEvidence(item => names ? item.features.some(f => names.has(f)) : true)
    .filter(item => names || item.evidence.current).map(item => itemOf(root, item, work.roadmapProject)).sort(mostUrgent)
  return { recorded: true, items: names ? items : items.slice(0, LIST_LIMIT), more: names ? 0 : Math.max(0, items.length - LIST_LIMIT) }
}

/** Two versions of one work with the evidence of each, and the files that differ between them. */
export function compareVersions(root, { work: id, from, to, workspace }) {
  const work = openWork(root, workspace), [item] = work?.reviewEvidence(row => row.work === id, { numbers: [from, to] }) ?? []
  const side = number => item?.evidence.details.find(d => d.number === number)
  if (!side(from) || !side(to)) return null
  const describe = detail => ({ ...detail, tests: testsOf(root, item.features, detail, work.roadmapProject),
    reviews: item.evidence.reviews.filter(r => r.version === detail.number) })
  return { work: id, from: describe(side(from)), to: describe(side(to)), between: work.filesBetween(side(from).commits, side(to).commits) }
}

/**
 * What the journal and the recorded runs say about exactly these commits, for the release record (release-view.js). A commit that
 * landed under another name brings the review of the commit it was handed in as, and `madeFor` says so. null without a journal.
 */
export function evidenceForCommit(root, commit, workspace) {
  const alone = { title: null, madeFor: commit, reviews: [], landed: [], ran: everyRun(root, [], [commit]), reported: [] }
  const work = openWork(root, workspace)
  if (!work) return { recorded: false, works: [alone] }
  const landedAs = detail => detail.attempts.flatMap(a => a.repositories.filter(r => r.commit === commit && r.state === 'succeeded').map(r => ({ ...r, by: a.by })))
  const works = work.reviewEvidence(() => true).flatMap(({ work: id, description: title, features, evidence }) => {
    const handedIn = evidence.versions.findLast(v => Object.values(v.commits).includes(commit))
    const number = handedIn?.number ?? evidence.details.find(d => landedAs(d).length)?.number
    if (!number) return []
    const [item] = number === evidence.current ? [{ evidence }] : work.reviewEvidence(row => row.work === id, { numbers: [number] })
    const detail = item.evidence.details.find(d => d.number === number)
    const landed = landedAs(detail), name = landed[0]?.name
    const madeFor = handedIn ? commit : detail.repositories.find(r => r.name === name)?.head.commit ?? null
    return [{ title, madeFor, landed, reviews: item.evidence.reviews.filter(r => r.version === number && !r.rejected),
      ran: [...detail.tests, ...everyRun(root, features, headsOf(detail))], reported: reportedOn(root, features, detail, work.roadmapProject) }]
  })
  return { recorded: true, works: works.length ? works : [alone] }
}

/** A review that approves: a pass, or findings of which none is still open. */
export const approves = review => review.verdict === 'pass' ||
  (review.verdict === 'findings' && !review.findings.some(f => f.state === 'open'))

const WITHDRAWS = ['changes_requested', 'findings_open'], UNPROVABLE = ['review_unproven', 'authorship_unknown']

/** How the approval of one version stands now. Each reviewer's newest word on it counts. */
function approvalOf(evidence, version) {
  const holds = evidence?.current === version ? evidence.holds : []
  const newest = new Map()
  for (const review of evidence?.reviews ?? [])
    if (review.version === version && !review.rejected && !newest.has(review.by)) newest.set(review.by, review)
  const words = [...newest.values()]
  if (holds.some(code => WITHDRAWS.includes(code)) || words.some(review => !approves(review))) return 'withdrawn'
  return words.length && !holds.some(code => UNPROVABLE.includes(code)) ? 'standing' : 'unknown'
}

/** For a package's saved list, read again on every request. The list and its receipt stay as recorded. */
export function approvalsNow(root, items, workspace) {
  const wanted = new Map(items.map(({ work, workVersion }) => [JSON.stringify([work, workVersion]), { work, workVersion }]))
  const names = new Set(items.map(item => item.work))
  const found = openWork(root, workspace)?.reviewEvidence(row => names.has(row.work)) ?? []
  return [...wanted.values()].map(({ work, workVersion }) => ({ work, workVersion,
    state: approvalOf(found.find(row => row.work === work)?.evidence, workVersion) }))
}

/** The part GET /api/validate carries: the version under review, its open findings and what is missing, never the files. */
export function reviewSummary(root, featureCode, workspace) {
  let answer
  try { answer = readReviews(root, { featureCode, workspace }) } catch (error) {
    console.warn('[review] review record unavailable:', error.message)
    return { state: 'unavailable' }
  }
  const works = answer.items.filter(item => item.version)
  if (!works.length) return { state: 'none' }
  return { state: 'recorded', works: works.map(({ title, version, missing, landed, reviews, requiredTests: required }) => ({ title, version: version.number, landed,
    repositories: version.repositories.map(({ name, base, head }) => ({ name, base, head })), requiredTests: required, missing,
    findings: reviews.flatMap(r => r.findings.map(({ id, severity, state }) => ({ id, severity, state, version: r.version, current: r.current, commits: r.commits }))) })) }
}
