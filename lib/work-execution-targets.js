// COMP-WORK-CONTROL-1 1.3. Exact Git objects behind a review or a proposal.
// Repository names resolve only through the private host registry. Commits, trees, bases and
// destination tips are read from raw objects each time. A branch of a working repository, a
// working tree or a tree named by the caller proves nothing.
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'
import { fingerprint } from './work-contracts.js'

// ---------------------------------------------------------------- 1. hardened Git
// A worker can write the repositories it builds in, and this process may run inside a Git
// hook. So no inherited variable but PATH, no user or system config, no replacement refs, no
// grafts, no commit-graph cache, no lazy fetch and no search above the registered path. Only
// raw objects and refs of `cwd` are read, never a URL that its config could redirect.
export const hardened = cwd => ({ env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
      GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: '/dev/null', GIT_NO_LAZY_FETCH: '1', GIT_CEILING_DIRECTORIES: dirname(cwd) } })

function git(cwd, args) {
  return execFileSync('git', ['-c', 'core.commitGraph=false', '-C', cwd, ...args], { encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, ...hardened(cwd) }).trim()
}

/** Read an exact stored file. A text conversion or trim would change the digest of a packed file. */
export function readBlob(cwd, oid) {
  if (typeof oid !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid)) throw Error('Expected a full Git object id')
  return execFileSync('git', ['-c', 'core.commitGraph=false', '-C', cwd, 'cat-file', 'blob', oid], {
    ...hardened(cwd), stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000, maxBuffer: 16 * 1024 * 1024 })
}

export function tryGit(cwd, args) {
  try { return git(cwd, args) } catch { return null }
}

/** One read of a repository inside one evaluation. `p.seen` lives as long as that evaluation,
 * so its many checks judge the same snapshot and no answer is carried to the next one. */
function read(p, cwd, args) {
  const key = JSON.stringify([cwd, args])
  if (!p.seen) return git(cwd, args)
  if (!p.seen.has(key)) p.seen.set(key, git(cwd, args))
  return p.seen.get(key)
}

/** A fact that could not be reproduced. The code tells a reader what to resolve. */
export class Unproven extends Error {
  constructor(code, message) { super(message); this.code = code }
}
const refuse = (message, code = 'targets_unproven') => { throw new Unproven(code, message) }

// ---------------------------------------------------------------- 2. registered repositories
export function repository(p, name) {
  const repos = p.execution?.repositories ?? {}
  const repo = Object.hasOwn(repos, name) && repos[name]
  if (!repo || !isAbsolute(repo.path ?? '') || realpathSync(repo.path) !== repo.path) throw Error('Unregistered repository ' + name)
  return repo
}

export function localRemote(p, name) {
  const { remote } = repository(p, name)
  if (!isAbsolute(remote ?? '') || realpathSync(remote) !== remote) throw Error('Only a registered local remote is verifiable here')
  return remote
}

export function resolveCommit(p, name, sha) {
  const { path } = repository(p, name)
  let found = null
  try { found = read(p, path, ['rev-parse', '--verify', '--end-of-options', sha + '^{commit}']) } catch { /* refused below */ }
  if (found !== sha) throw Error('Commit not found in registered repository ' + name)
}

// The object store behind a path. Linked worktrees and nested paths of one repository share it.
function storeOf(p, path) {
  try { return realpathSync(read(p, realpathSync(path), ['rev-parse', '--path-format=absolute', '--git-common-dir'])) } catch { return null }
}
const storesOf = (p, { path, remote }) => [path, remote].filter(Boolean).map(at => storeOf(p, at)).filter(Boolean)

/** Pin where each name points now. Two names for one repository would let a single change
 * count twice, or let one name be reviewed and the other merged. */
export function registrationOf(p, names) {
  const pins = {}
  for (const name of [...names].sort()) {
    const { path, remote = null } = repository(p, name)
    const store = storeOf(p, path) ?? refuse('Not a Git repository root: ' + name)
    const mine = storesOf(p, { path, remote })
    for (const [other, repo] of Object.entries(p.execution.repositories))
      if (other !== name && storesOf(p, repo).some(s => mine.includes(s))) refuse('Repository ' + name + ' is also registered as ' + other)
    pins[name] = fingerprint({ name, path, store, remote, format: read(p, path, ['rev-parse', '--show-object-format']) })
  }
  return pins
}

export function sameKeys(message, first, ...rest) {
  const keys = value => fingerprint(Object.keys(value ?? {}).sort())
  if (rest.some(value => keys(value) !== keys(first))) refuse(message)
}

// ---------------------------------------------------------------- 3. commits and trees
const LENGTH = { sha1: 40, sha256: 64 }

/** The recomputed tree of each exact commit, in that repository's own object format. */
export function treesOf(p, commits) {
  return Object.fromEntries(Object.entries(commits).sort(([a], [b]) => a.localeCompare(b)).map(([name, sha]) => {
    const { path } = repository(p, name)
    if (sha.length !== LENGTH[read(p, path, ['rev-parse', '--show-object-format'])]) refuse('Not a full commit id for ' + name)
    resolveCommit(p, name, sha)
    return [name, read(p, path, ['rev-parse', '--verify', '--end-of-options', sha + '^{tree}'])]
  }))
}

/** A reviewed commit map with the trees its report claims. */
export function verifyReviewed(p, reviewed, trees) {
  sameKeys('Reviewed and tree repositories differ', reviewed, trees)
  const registration = registrationOf(p, Object.keys(reviewed)), actual = treesOf(p, reviewed)
  for (const name of Object.keys(actual)) if (actual[name] !== trees[name]) refuse('Reviewed tree is not the tree of its commit in ' + name)
  return { registration, trees: actual }
}

// ---------------------------------------------------------------- 4. proposals
const descends = (path, base, commit) => tryGit(path, ['merge-base', '--is-ancestor', base, commit]) !== null

/** Is this commit the tip of the registered destination, or already behind it? */
export function reached(p, name, destination, commit) {
  const remote = localRemote(p, name), tip = tryGit(remote, ['show-ref', '--verify', '--hash', '--', destination])
  return Boolean(tip) && descends(remote, commit, tip)
}

/** Verify every proposed commit against its approved tree, base and registered destination.
 * `landed` names what this attempt already put there: that must still be there instead. */
export function verifyProposed(p, targets, merge, landed = {}) {
  if (!targets || !merge) refuse('The attempt names no merge targets')
  sameKeys('Merge and target repositories differ', targets, merge)
  const registration = registrationOf(p, Object.keys(targets)), trees = treesOf(p, targets)
  for (const [name, { destination, expectedBase, tree }] of Object.entries(merge)) {
    const { path, destinations } = repository(p, name)
    if (tryGit(path, ['check-ref-format', destination]) === null || !destination.startsWith('refs/heads/') || !destinations?.includes(destination))
      refuse('Destination ' + destination + ' is not registered for ' + name)
    if (trees[name] !== tree) refuse('Proposed tree is not the tree of its commit in ' + name)
    resolveCommit(p, name, expectedBase)
    if (targets[name] === expectedBase || !descends(path, expectedBase, targets[name]))
      refuse('Proposed commit does not build on its expected base in ' + name)
    if (landed[name] ? !reached(p, name, destination, landed[name])
      : tryGit(localRemote(p, name), ['show-ref', '--verify', '--hash', '--', destination]) !== expectedBase)
      refuse(landed[name] ? 'A confirmed landing is no longer on its destination in ' + name : 'The destination moved away from the expected base in ' + name, 'base_moved')
  }
  return { registration, trees }
}

/** Unlanded commits behind any of `heads`. A repository that hides history proves nothing. */
export function unlandedCommits(p, name, heads, base) {
  const { path } = repository(p, name)
  if (read(p, path, ['rev-parse', '--is-shallow-repository']) !== 'false') refuse('Repository history is cut off in ' + name, 'authorship_unknown')
  return read(p, path, ['rev-list', ...new Set(heads), '^' + base, '--']).split('\n').filter(Boolean)
}
