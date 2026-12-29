// The release that the reviewed manifest names. This directory is outside the distributed application.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const registry = 'https://registry.npmjs.org/'
export const scoped = key => '@smartmemory/' + key
// The only packages this workflow may publish. Dependencies come first.
const known = ['stratum', 'stratum-ui', 'wiki-components', 'compose', 'compose-mcp'].map(scoped)
const [stratum, stratumUi, wiki, compose, wrapper] = known
const sourceNames = ['compose', 'stratum', 'cadence', 'wiki']
const plainVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export const digest = data => createHash('sha256').update(data).digest('hex')
export const integrityOf = data => 'sha512-' + createHash('sha512').update(data).digest('base64')

export const isPlain = version => plainVersion.test(version)

export function isNewer(version, other) {
  const [a, b] = [version, other].map(text => text.split('.').map(Number))
  const i = a.findIndex((number, at) => number !== b[at])
  return i !== -1 && a[i] > b[i]
}

function onlyKeys(object, allowed, what) {
  assert(object && typeof object === 'object' && !Array.isArray(object), what + ' must be an object')
  for (const key of Object.keys(object)) assert(allowed.includes(key), 'Unknown entry in ' + what + ': ' + key)
}

// The version, its temporary tag, the packages and the default versions they replace.
export function parseManifest(manifest) {
  onlyKeys(manifest, ['version', 'tag', 'sources', 'packages', 'alongside'], 'manifest')
  const { version, tag, sources, packages: listed, alongside = {} } = manifest
  assert.match(version, plainVersion)
  // A tag with the version in its name cannot be a default tag or the leftover of another release.
  assert(['suite-', 'release-'].some(start => tag === start + version.replaceAll('.', '-')), 'Unexpected temporary tag')
  onlyKeys(sources, sourceNames, 'sources')
  assert(sources.compose, 'Name the Compose commit')
  for (const commit of Object.values(sources)) assert.match(commit, /^[a-f0-9]{40}$/)

  onlyKeys(listed, known, 'packages')
  const packages = known.filter(name => name in listed).map(name => {
    onlyKeys(listed[name], ['latest', 'sha256'], name)
    const { latest, sha256: sha } = listed[name]
    assert.match(latest, plainVersion)
    assert.match(sha, /^[a-f0-9]{64}$/)
    assert(isNewer(version, latest), 'latest would not move forward on ' + name)
    return { name, version, tag, latest, file: name.slice(1).replace('/', '-') + '-' + version + '.tgz', sha }
  })
  assert(packages.length, 'Name at least one package')

  // A Compose release without its wrapper is tried with the wrapper that is already public.
  const wrapperStays = compose in listed && !(wrapper in listed)
  assert.deepEqual(Object.keys(alongside), wrapperStays ? [wrapper] : [], 'Unexpected packages alongside the release')
  for (const other of Object.values(alongside)) assert.match(other, plainVersion)
  return {
    version, tag, source: sources.compose, packages,
    alongside: Object.entries(alongside).map(([name, other]) => ({ name, version: other })),
  }
}

// Require the hash supplied by the release operator to agree with the reviewed commit.
export function readSuite(expected) {
  const bytes = readFileSync(new URL('./manifest.json', import.meta.url))
  assert.match(expected ?? '', /^[a-f0-9]{64}$/)
  assert.equal(digest(bytes), expected, 'Unexpected acceptance manifest')
  return parseManifest(JSON.parse(bytes))
}

// Read just one metadata file. Never execute or unpack a release into the checkout.
function entry(path, file) {
  return JSON.parse(execFileSync('tar', ['-xOf', path, 'package/' + file]))
}

// Return the exact pins to versions outside this release. The registry has to prove them.
function checkPackage(path, p, suite) {
  const meta = entry(path, 'package.json')
  assert.equal(meta.name, p.name)
  assert.equal(meta.version, p.version)
  assert(!meta.private, p.name + ' is private')
  assert.deepEqual(meta.publishConfig, { access: 'public' })
  const released = name => suite.packages.some(other => other.name === name)
  if (p.name === wrapper && released(compose)) assert.equal(meta.dependencies[compose], '^' + p.version)
  if (p.name !== compose) return []
  assert.deepEqual(entry(path, '.compose-release.json'), { commit: suite.source, uncommitted: false })
  const pins = {
    [stratum]: meta.dependencies?.[stratum],
    [stratumUi]: meta.dependencies?.[stratumUi],
    [wiki]: meta.devDependencies?.[wiki],
  }
  for (const [name, pin] of Object.entries(pins)) {
    assert.match(pin ?? '', plainVersion, 'Compose must pin one exact version of ' + name)
    if (released(name)) assert.equal(pin, p.version, 'Compose must pin the released ' + name)
  }
  return Object.entries(pins).filter(([name]) => !released(name)).map(([name, version]) => ({ name, version }))
}

// Check the complete set before the first publish. An unknown or private tarball fails closed.
export function verifyArchives(folder, suite) {
  const files = readdirSync(folder).sort()
  assert.deepEqual(files, suite.packages.map(p => p.file).sort())
  return suite.packages.map(p => {
    const path = join(folder, p.file)
    assert(lstatSync(path).isFile(), 'Expected a regular file for ' + p.name)
    const bytes = readFileSync(path)
    assert.equal(digest(bytes), p.sha, 'Unexpected archive for ' + p.name)
    return { ...p, path, integrity: integrityOf(bytes), pins: checkPackage(path, p, suite) }
  })
}

// Everything this release relies on but does not publish.
export const outsidePackages = (suite, packages) => [...packages.flatMap(p => p.pins), ...suite.alongside]
