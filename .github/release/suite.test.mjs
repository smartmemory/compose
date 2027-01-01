// The manifest, the archives and the registry states. No network, no key.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendFileSync, copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { digest, outsidePackages, parseManifest, readSuite, scoped, verifyArchives } from './suite.mjs'
import { isMaintainer, releaseState, transientRead } from './registry.mjs'
import { commit, manifestOf, pack } from './fixture.mjs'

const all = ['stratum', 'stratum-ui', 'wiki-components', 'compose', 'compose-mcp']
const allNew = {
  compose: {
    dependencies: { [scoped('stratum')]: '2.1.0', [scoped('stratum-ui')]: '2.1.0' },
    devDependencies: { [scoped('wiki-components')]: '2.1.0' },
  },
  'compose-mcp': { dependencies: { [scoped('compose')]: '^2.1.0' } },
}

function folderOf(t) {
  const folder = mkdtempSync(join(tmpdir(), 'test_release_copy_'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}

function build(t, keys, version, changes = {}) {
  const folder = folderOf(t)
  const paths = Object.fromEntries(keys.map(key => [key, pack(folder, key, version, changes[key])]))
  return { folder, paths, suite: parseManifest(manifestOf(paths, version)) }
}

test('only the registry download of each accepted archive can yield that publication receipt', async t => {
  const { folder, suite } = build(t, all, '2.1.0', allNew)
  const [first, second] = verifyArchives(folder, suite)
  const { publicationReceipt } = await import('./registry.mjs')
  const metadata = { name: first.name, 'dist-tags': { latest: first.latest }, versions: {} }
  const bytes = readFileSync(first.path)
  assert.throws(() => publicationReceipt(first, metadata, bytes), /not published/)
  metadata.versions[first.version] = { version: first.version, dist: { integrity: first.integrity } }
  assert.throws(() => publicationReceipt(first, metadata, readFileSync(second.path)), /Download mismatch/)
  assert.throws(() => publicationReceipt(second, metadata, bytes))
  assert.deepEqual(publicationReceipt(first, metadata, bytes), {
    registry: 'https://registry.npmjs.org/', package: first.name, version: first.version, checksum: first.sha,
  })
})

test('the manifest in the repository is valid and bound to the digest of the operator', () => {
  const sha = digest(readFileSync(new URL('./manifest.json', import.meta.url)))
  assert.ok(readSuite(sha).packages.length)
  assert.throws(() => readSuite('0'.repeat(64)), /Unexpected acceptance manifest/)
  assert.throws(() => readSuite(undefined), assert.AssertionError)
})

test('one package or all five are released in dependency order', t => {
  const one = build(t, ['compose'], '2.0.1')
  assert.deepEqual(one.suite.packages.map(p => [p.name, p.version, p.latest, p.tag]),
    [[scoped('compose'), '2.0.1', '2.0.0', 'release-2-0-1']])
  assert.equal(one.suite.source, commit)
  assert.deepEqual(outsidePackages(one.suite, verifyArchives(one.folder, one.suite)).map(p => p.name + '@' + p.version), [
    scoped('stratum@2.0.0'), scoped('stratum-ui@2.0.0'), scoped('wiki-components@2.0.0'), scoped('compose-mcp@2.0.0'),
  ])
  const five = build(t, [...all].reverse(), '2.1.0', allNew)
  const packages = verifyArchives(five.folder, five.suite)
  assert.deepEqual(packages.map(p => p.name), all.map(scoped))
  assert.deepEqual(outsidePackages(five.suite, packages), [])
})

test('a manifest that is not exact is refused', t => {
  const { paths } = build(t, ['compose'], '2.0.1')
  const wrong = {
    'a default tag': m => { m.tag = 'latest' },
    'the tag of another release': m => { m.tag = 'suite-2-0-0' },
    'a range as version': m => { m.version = '^2.0.1' },
    'latest that would move backwards': m => { m.packages[scoped('compose')].latest = '2.0.10' },
    'latest that would not move': m => { m.packages[scoped('compose')].latest = '2.0.1' },
    'an unknown package': m => { m.packages[scoped('other')] = m.packages[scoped('compose')] },
    'an unknown setting': m => { m.packages[scoped('compose')].force = true },
    'no package': m => { m.packages = {} },
    'no Compose commit': m => { delete m.sources.compose },
    'a branch instead of a commit': m => { m.sources.compose = 'main' },
    'a short digest': m => { m.packages[scoped('compose')].sha256 = 'abc' },
    'no wrapper to try Compose with': m => { delete m.alongside },
    'another package alongside': m => { m.alongside = { [scoped('stratum')]: '2.0.0' } },
  }
  for (const [name, change] of Object.entries(wrong)) {
    const manifest = manifestOf(paths)
    assert.ok(parseManifest(structuredClone(manifest)))
    change(manifest)
    assert.throws(() => parseManifest(manifest), assert.AssertionError, name)
  }
})

test('missing, additional and altered files stop the entire release', t => {
  const { paths, suite } = build(t, all, '2.1.0', allNew)
  const folder = folderOf(t)
  const last = suite.packages.at(-1)
  for (const p of suite.packages.slice(0, -1)) copyFileSync(paths[p.name.split('/')[1]], join(folder, p.file))
  assert.throws(() => verifyArchives(folder, suite), assert.AssertionError)
  copyFileSync(paths['compose-mcp'], join(folder, last.file))
  assert.equal(verifyArchives(folder, suite).length, 5)
  for (const name of ['other.tgz', '.npmrc']) {
    const extra = join(folder, name)
    appendFileSync(extra, '# unexpected\n')
    assert.throws(() => verifyArchives(folder, suite), assert.AssertionError)
    rmSync(extra)
  }
  appendFileSync(join(folder, last.file), 'drift')
  assert.throws(() => verifyArchives(folder, suite), /Unexpected archive/)
})

test('an archive with another commit, open pins or the wrong package is refused', t => {
  const pins = needed => ({ dependencies: { [scoped('stratum')]: needed, [scoped('stratum-ui')]: '2.0.0' } })
  const wrong = {
    'another commit': { stamp: { commit: 'd'.repeat(40), uncommitted: false } },
    'uncommitted files': { stamp: { commit, uncommitted: true } },
    'a range for Stratum': pins('^2.0.0'),
    'no pin for Stratum': pins(undefined),
    'a private package': { private: true },
    'another version': { version: '2.0.2' },
    'another name': { name: scoped('stratum') },
    'other publish settings': { publishConfig: { access: 'public', tag: 'latest' } },
  }
  for (const [name, change] of Object.entries(wrong)) {
    const { folder, suite } = build(t, ['compose'], '2.0.1', { compose: change })
    assert.throws(() => verifyArchives(folder, suite), assert.AssertionError, name)
  }
  // With Stratum in the same release, Compose has to pin the new one.
  const { folder, suite } = build(t, ['stratum', 'compose'], '2.0.1')
  assert.throws(() => verifyArchives(folder, suite), /must pin the released/)
})

test('retry only transient reads, never a rejected version or a mismatched download', () => {
  assert.ok(transientRead(new DOMException('read timed out', 'TimeoutError')))
  assert.ok(transientRead(new Error('terminated', { cause: { code: 'UND_ERR_SOCKET' } })))
  assert.ok(transientRead(new Error('reset', { cause: { code: 'ECONNRESET' } })))
  assert.ok(transientRead(Object.assign(new Error('not there yet'), { status: 404 })))
  assert.equal(transientRead(Object.assign(new Error('forbidden'), { status: 403 })), false)
  assert.equal(transientRead(new Error('unexpected version')), false)
  assert.equal(transientRead(new assert.AssertionError({ message: 'Download mismatch' })), false)
})

test('a partially promoted release resumes only from matching versions and tags', t => {
  const { folder, suite } = build(t, all, '2.1.0', allNew)
  const packages = verifyArchives(folder, suite)
  for (const p of packages) {
    const info = { name: p.name, versions: {}, 'dist-tags': { latest: p.latest } }
    assert.deepEqual(releaseState(p, info), { exists: false, staged: false, latest: false })
    info['dist-tags'][p.tag] = p.version
    assert.throws(() => releaseState(p, info), /Tag has no matching version/)
    info.versions[p.version] = { version: p.version, dist: { integrity: p.integrity } }
    assert.deepEqual(releaseState(p, info), { exists: true, staged: true, latest: false })
    info['dist-tags'].latest = p.version
    assert.deepEqual(releaseState(p, info), { exists: true, staged: true, latest: true })
    delete info['dist-tags'][p.tag]
    assert.deepEqual(releaseState(p, info), { exists: true, staged: false, latest: true })
    info.versions[p.version].deprecated = 'yes'
    assert.throws(() => releaseState(p, info), /deprecated/)
    delete info.versions[p.version].deprecated
    info.versions[p.version].dist.integrity = packages.find(other => other !== p).integrity
    assert.throws(() => releaseState(p, info), /Different bytes/)
    info['dist-tags'].latest = '2.2.0'
    assert.throws(() => releaseState(p, info), /unexpected latest/)
  }
})

test('only an account that maintains the package passes', () => {
  const [p, other] = [{ name: scoped('compose') }, { name: scoped('stratum') }]
  const info = { name: p.name, maintainers: [{ name: 'somebody' }, { name: 'releaser' }] }
  assert.equal(isMaintainer(p, info, 'releaser'), true)
  for (const user of ['release', 'Releaser', '', undefined]) assert.equal(isMaintainer(p, info, user), false)
  assert.equal(isMaintainer(p, { name: p.name }, 'releaser'), false)
  assert.throws(() => isMaintainer(other, info, 'releaser'), assert.AssertionError)
})
