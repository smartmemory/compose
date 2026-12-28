// Reviewed 2.0.0 npm archives only. This directory is outside the distributed application.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const version = '2.0.0'
export const tag = 'suite-2-0-0'
export const registry = 'https://registry.npmjs.org/'
const previous = {
  stratum: '0.7.4',
  'stratum-ui': '0.1.1',
  'wiki-components': '0.7.0',
  compose: '0.7.3',
  'compose-mcp': '0.7.3',
}

export const digest = data => createHash('sha256').update(data).digest('hex')

// Require the hash supplied by the release operator to agree with the reviewed commit.
export function readSuite(expected) {
  const bytes = readFileSync(new URL('./manifest.json', import.meta.url))
  assert.match(expected, /^[a-f0-9]{64}$/)
  assert.equal(digest(bytes), expected, 'Unexpected acceptance manifest')
  const manifest = JSON.parse(bytes)
  const sources = ['compose', 'stratum', 'cadence', 'wiki']
  assert.deepEqual(Object.keys(manifest).sort(), [...sources, 'artifacts'].sort())
  for (const source of sources) assert.match(manifest[source], /^[a-f0-9]{40}$/)
  const packages = Object.entries(previous).map(([key, latest]) => {
    const file = 'smartmemory-' + key + '-' + version + '.tgz'
    const sha = manifest.artifacts[file]
    assert.match(sha, /^[a-f0-9]{64}$/)
    return { name: '@smartmemory/' + key, latest, file, sha }
  })
  assert.deepEqual(Object.keys(manifest.artifacts).sort(), packages.map(p => p.file).sort())
  return { source: manifest.compose, packages }
}

// Read just one metadata file. Never execute or unpack a release into the checkout.
function entry(path, file) {
  return JSON.parse(execFileSync('tar', ['-xOf', path, 'package/' + file]))
}

function checkPackage(path, name, source) {
  const meta = entry(path, 'package.json')
  assert.equal(meta.name, name)
  assert.equal(meta.version, version)
  assert(!meta.private, name + ' is private')
  assert.deepEqual(meta.publishConfig, { access: 'public' })
  if (name === '@smartmemory/compose') {
    assert.deepEqual(entry(path, '.compose-release.json'), { commit: source, uncommitted: false })
    assert.equal(meta.dependencies['@smartmemory/stratum'], version)
    assert.equal(meta.dependencies['@smartmemory/stratum-ui'], version)
    assert.equal(meta.devDependencies['@smartmemory/wiki-components'], version)
  }
  if (name === '@smartmemory/compose-mcp') {
    assert.equal(meta.dependencies['@smartmemory/compose'], '^' + version)
  }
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
    const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64')
    checkPackage(path, p.name, suite.source)
    return { ...p, path, integrity }
  })
}
