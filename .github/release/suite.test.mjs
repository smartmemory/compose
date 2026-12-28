// Exercise the downloaded release and state transitions without making registry writes.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { copyFileSync, mkdtempSync, rmSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { readSuite, verifyArchives, version, tag } from './suite.mjs'
import { isMaintainer, releaseState, transientRead } from './registry.mjs'

const suite = readSuite(process.env.MANIFEST_SHA256)
const packages = verifyArchives(resolve(process.env.ARCHIVES), suite)

test('the accepted five public archives are in dependency order', () => {
  assert.deepEqual(packages.map(p => p.name), [
    '@smartmemory/stratum', '@smartmemory/stratum-ui', '@smartmemory/wiki-components',
    '@smartmemory/compose', '@smartmemory/compose-mcp',
  ])
  assert.throws(() => readSuite('0'.repeat(64)), /Unexpected acceptance manifest/)
})

test('missing, additional and altered files stop the entire release', t => {
  const folder = mkdtempSync(join(tmpdir(), 'test_release_copy_'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  for (const p of packages.slice(0, -1)) copyFileSync(p.path, join(folder, p.file))
  assert.throws(() => verifyArchives(folder, suite), assert.AssertionError)
  const last = packages.at(-1)
  copyFileSync(last.path, join(folder, last.file))
  const extra = join(folder, 'other.tgz')
  copyFileSync(last.path, extra)
  assert.throws(() => verifyArchives(folder, suite), assert.AssertionError)
  rmSync(extra)
  const settings = join(folder, '.npmrc')
  appendFileSync(settings, '# unexpected settings\n')
  assert.throws(() => verifyArchives(folder, suite), assert.AssertionError)
  rmSync(settings)
  appendFileSync(join(folder, last.file), 'drift')
  assert.throws(() => verifyArchives(folder, suite), /Unexpected archive/)
})

test('retry only transient reads, never a rejected version or a mismatched download', () => {
  assert.ok(transientRead(new DOMException('read timed out', 'TimeoutError')))
  assert.ok(transientRead(new Error('terminated', { cause: { code: 'UND_ERR_SOCKET' } })))
  assert.ok(transientRead(new Error('reset', { cause: { code: 'ECONNRESET' } })))
  assert.equal(transientRead(new Error('unexpected version')), false)
  assert.equal(transientRead(new assert.AssertionError({ message: 'Download mismatch' })), false)
})

test('a partially promoted release resumes only from matching versions and tags', () => {
  for (const p of packages) {
    const info = { name: p.name, versions: {}, 'dist-tags': { latest: p.latest } }
    assert.deepEqual(releaseState(p, info), { exists: false, staged: false, latest: false })
    info['dist-tags'][tag] = version
    assert.throws(() => releaseState(p, info), /Tag has no matching version/)
    info.versions[version] = { version, dist: { integrity: p.integrity } }
    assert.deepEqual(releaseState(p, info), { exists: true, staged: true, latest: false })
    info['dist-tags'].latest = version
    assert.deepEqual(releaseState(p, info), { exists: true, staged: true, latest: true })
    delete info['dist-tags'][tag]
    assert.deepEqual(releaseState(p, info), { exists: true, staged: false, latest: true })
    info.versions[version].dist.integrity = packages.find(other => other !== p).integrity
    assert.throws(() => releaseState(p, info), /Different bytes/)
    info['dist-tags'].latest = '2.1.0'
    assert.throws(() => releaseState(p, info), /unexpected latest/)
  }
})

test('only an account that maintains the package passes', () => {
  const [p, other] = packages
  const info = { name: p.name, maintainers: [{ name: 'somebody' }, { name: 'releaser' }] }
  assert.equal(isMaintainer(p, info, 'releaser'), true)
  for (const user of ['release', 'Releaser', '', undefined]) assert.equal(isMaintainer(p, info, user), false)
  assert.equal(isMaintainer(p, { name: p.name }, 'releaser'), false)
  assert.throws(() => isMaintainer(other, info, 'releaser'), assert.AssertionError)
})
