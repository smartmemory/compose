// COMP-WORK-CONTROL-1 1.5. The one local push behind a claim.
// The child runs in a private launcher repository that only borrows the source objects, so
// no config, hook or remote of a repository a worker writes in can redirect it. It pushes one
// exact commit to one local remote, and only while that remote still holds the approved base.
import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { writeWhole } from './work-journal.js'
import { hardened, tryGit } from './work-execution-targets.js'

export const PUSH_TIMEOUT_MS = 60000
const folder = (root, id) => join(root, '.compose', 'data', 'work-control', 'launch', id)

// ---------------------------------------------------------------- 1. launcher
/** Everything slow, done before the lock. Nothing is pushed here. */
export function prepareLaunch(root, { path }) {
  const id = randomUUID(), dir = folder(root, id), format = tryGit(path, ['rev-parse', '--show-object-format'])
  const objects = tryGit(path, ['rev-parse', '--path-format=absolute', '--git-path', 'objects'])
  if (!format || !objects) throw Error('Source repository cannot be read')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (tryGit(dir, ['init', '-q', '--bare', '--template=', '--object-format=' + format, '.']) === null) throw Error('Launcher repository failed')
  return { id, dir, objects }
}

export const dropLaunch = (root, id) => { if (id) rmSync(folder(root, id), { recursive: true, force: true }) }

// ---------------------------------------------------------------- 2. the child
/** Start now and return at once. Call it under the lock, right after the claim is confirmed.
 * `done` resolves when the child has ended and its exit record is on disk. It never rejects. */
export function startPush({ dir, objects }, { commit, destination, expectedBase, remote }) {
  const log = openSync(join(dir, 'output'), 'a', 0o600)
  const { env } = hardened(dir), args = ['-c', 'core.hooksPath=/dev/null', '-C', dir, 'push', '--porcelain', '--no-follow-tags',
    '--force-with-lease=' + destination + ':' + expectedBase, '--', remote, commit + ':' + destination]
  const exited = new Promise(resolve => {
    const child = spawn('git', args, { env: { ...env, GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(objects) },
      stdio: ['ignore', log, log], timeout: PUSH_TIMEOUT_MS })
    child.once('error', error => { if (child.pid === undefined) resolve({ started: false, code: null, signal: null, error: error.code ?? 'spawn' }) })
    child.once('close', (code, signal) => resolve({ started: true, code, signal }))
  }).finally(() => closeSync(log))
  return { done: exited.then(exit => record(dir, exit)) }
}

function record(dir, exit) {
  const output = readFileSync(join(dir, 'output'), 'utf8').slice(0, 4000)
  const value = { ...exit, output }
  try { writeWhole(join(dir, 'exit.json'), Buffer.from(JSON.stringify(value))) }
  catch (error) { console.warn('[compose] Push exit NOT recorded: ' + error.message) }
  return value
}

// ---------------------------------------------------------------- 3. exit record
/** How the child ended, or null when that is not known. */
export function readExit(root, id) {
  const file = id && join(folder(root, id), 'exit.json')
  if (!file || !existsSync(file)) return null
  const exit = JSON.parse(readFileSync(file, 'utf8'))
  return exit.started && exit.code === null ? null : exit
}

/** Plain reading of an ended push that did not land. Null when it proves nothing. */
export function refusalOf(exit) {
  if (!exit) return null
  if (!exit.started) return { status: 'failed', code: 'push_not_started', reason: 'The push never started' }
  const line = exit.output.split('\n').find(row => row.startsWith('!\t'))
  if (exit.code === 0 || !line) return null
  return line.includes('[remote rejected]') ? { status: 'refused', code: 'remote_refused', reason: 'The remote refused the push' }
    : { status: 'failed', code: 'base_moved', reason: 'The destination no longer held the approved base' }
}
