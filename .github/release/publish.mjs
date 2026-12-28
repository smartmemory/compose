// Manual release in dependency order. Rehearse the whole set before any upload.
// Registry state is the checkpoint. All five downloads must match before latest moves.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { digest, readSuite, registry, tag, verifyArchives, version } from './suite.mjs'
import { confirm, inspect, requireMaintainer } from './registry.mjs'

const mode = process.argv[2]
assert(['check', 'access', 'upload', 'promote', 'verify'].includes(mode))
const { ARCHIVES, MANIFEST_SHA256 } = process.env
const suite = readSuite(MANIFEST_SHA256)
const packages = verifyArchives(resolve(ARCHIVES), suite)

// Never run package lifecycle scripts while handling publishing credentials.
function npm(...args) {
  // Only absolute paths to the checked files cross into this clean working directory.
  const cwd = mkdtempSync(join(tmpdir(), 'compose_release_'))
  try {
    return execFileSync('npm', [...args, '--registry=' + registry, '--ignore-scripts'], {
      cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 180000,
    }).trim()
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

// A key limited to packages may not list the account's rights. The registry names the maintainers to everybody.
async function checkAccess() {
  const user = npm('whoami')
  for (const p of packages) await requireMaintainer(p, user)
  console.log('npm recognized the account and its package memberships. Key write scope is untested.')
}

// Require the exact archive bytes even in the dry run. Never build from a checkout.
function publish(p, dry) {
  assert.equal(digest(readFileSync(p.path)), p.sha, 'Archive changed before upload: ' + p.name)
  const args = ['publish', p.path, '--access=public', '--tag=' + tag, '--json']
  const output = JSON.parse(npm(...args, ...(dry ? ['--dry-run'] : [])))
  const result = output[p.name] ?? output
  assert.equal(result.name, p.name)
  assert.equal(result.version, version)
  assert.equal(result.integrity, p.integrity)
  console.log(dry ? 'Rehearsed' : 'Uploaded', p.name, version, p.sha)
}

async function upload() {
  for (const p of packages) {
    if ((await inspect(p)).exists) continue
    publish(p, false)
    await confirm(p, state => state.exists)
  }
}

// Never remove a version. Resume any partially completed tag moves on the next dispatch.
async function promote() {
  for (const p of packages) {
    const state = await inspect(p)
    assert(state.exists)
    if (!state.latest) {
      npm('dist-tag', 'add', p.name + '@' + version, 'latest')
      await confirm(p, current => current.latest)
    }
  }
  for (const p of packages) {
    const state = await inspect(p)
    assert(state.latest)
    if (state.staged) {
      npm('dist-tag', 'rm', p.name, tag)
      await confirm(p, current => current.latest && !current.staged)
    }
  }
}

async function run() {
  if (mode === 'access') return checkAccess()
  if (mode === 'verify') {
    await Promise.all(packages.map(p => confirm(p, s => s.latest && !s.staged)))
    return
  }
  const states = await Promise.all(packages.map(inspect))
  if (mode === 'check') {
    for (const [i, p] of packages.entries()) {
      if (!states[i].exists) publish(p, true)
    }
    return
  }
  assert.equal(process.env.GITHUB_REPOSITORY, 'smartmemory/compose')
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main')
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch')
  assert.equal(process.env.RELEASE_ACTION, 'publish')
  await checkAccess()
  if (mode === 'upload') return upload()
  assert(states.every(s => s.exists), 'Wait for every verified version before changing latest')
  await promote()
}

await run()
