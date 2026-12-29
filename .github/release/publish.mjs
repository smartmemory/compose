// Manual release in dependency order. Rehearse the whole set before any upload.
// Registry state is the checkpoint. Every download must match before latest moves.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { digest, outsidePackages, readSuite, registry, verifyArchives } from './suite.mjs'
import { confirm, confirmUncached, inspect, provePublic, requireMaintainer } from './registry.mjs'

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
  const args = ['publish', p.path, '--access=public', '--tag=' + p.tag, '--json']
  const output = JSON.parse(npm(...args, ...(dry ? ['--dry-run'] : [])))
  const result = output[p.name] ?? output
  assert.equal(result.name, p.name)
  assert.equal(result.version, p.version)
  assert.equal(result.integrity, p.integrity)
  console.log(dry ? 'Rehearsed' : 'Uploaded', p.name, p.version, p.sha)
}

// npm may refuse a version it does not show yet, left by an interrupted run. Its bytes are compared next.
const alreadyUploaded = error => /cannot publish over/i.test(String(error.stdout) + error.stderr)

async function upload() {
  for (const p of packages) {
    if ((await inspect(p)).exists) {
      console.log('Already uploaded with equal bytes:', p.name, p.version)
      continue
    }
    try {
      publish(p, false)
    } catch (error) {
      if (!alreadyUploaded(error)) throw error
      console.log('npm already has this version. Comparing it:', p.name, p.version)
    }
    await confirm(p, state => state.exists)
  }
}

// Never remove a version. Resume any partially completed tag moves on the next dispatch.
async function promote() {
  for (const p of packages) {
    await confirm(p, current => current.exists)
    // Nothing may come between this read and the move.
    const state = await confirmUncached(p, current => current.exists)
    if (!state.latest) npm('dist-tag', 'add', p.name + '@' + p.version, 'latest')
    // Another publisher may have been at work in the same moment. Then this stops the run.
    await confirmUncached(p, current => current.latest)
  }
  for (const p of packages) {
    const state = await confirm(p, current => current.latest)
    if (!state.staged) continue
    try {
      npm('dist-tag', 'rm', p.name, p.tag)
    } catch {
      console.log('npm did not remove the temporary tag', p.tag, 'from', p.name)
    }
  }
}

// The release is complete when latest is right. The key may not be allowed to remove a tag.
async function verify() {
  const states = await Promise.all(packages.map(async p => {
    await confirmUncached(p, state => state.latest)
    return confirm(p, state => state.latest)
  }))
  for (const [i, p] of packages.entries()) {
    if (states[i].staged) {
      console.log('::warning::' + p.name + ' still shows the temporary tag ' + p.tag +
        '. latest is ' + p.version + ', so the release is complete. A maintainer can remove the tag later.')
    }
  }
  console.log('Release complete: latest is right on every package.')
}

async function run() {
  if (mode === 'access') return checkAccess()
  if (mode === 'verify') return verify()
  await Promise.all(outsidePackages(suite, packages).map(provePublic))
  if (mode === 'check') {
    const states = await Promise.all(packages.map(inspect))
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
  // Every verified version must be there before the first default tag moves.
  await Promise.all(packages.map(p => confirm(p, state => state.exists)))
  await promote()
}

await run()
