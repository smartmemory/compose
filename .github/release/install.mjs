// Before upload, exercise the archives. After upload, require npm to find transitive
// dependencies from the wrapper alone. Both runs use an empty home.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { readSuite, registry, verifyArchives, version } from './suite.mjs'
import { confirm } from './registry.mjs'

const { ARCHIVES, MANIFEST_SHA256 } = process.env
const source = process.argv[2]
assert(['archives', 'registry'].includes(source))
const packages = verifyArchives(resolve(ARCHIVES), readSuite(MANIFEST_SHA256))
if (source === 'registry') await Promise.all(packages.map(p => confirm(p, result => result.exists)))

// npm verifies files against the registry. Match its lock entries to the approved bytes.
function smoke(home, name, direct, expected, commands) {
  const cwd = join(home, name)
  mkdirSync(cwd)
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'test-suite-' + name, private: true }))
  const env = { HOME: home, PATH: process.env.PATH, CI: '1', COMPOSE_NO_PLUGIN_INSTALL: '1' }
  const inputs = source === 'archives'
    ? expected.map(key => packages.find(p => p.name === '@smartmemory/' + key).path)
    : direct.map(key => '@smartmemory/' + key + '@' + version)
  execFileSync('npm', [
    'install', '--registry=' + registry, '--ignore-scripts', '--no-fund', '--no-audit',
    '--package-lock=true', '--prefer-online', ...inputs,
  ], { cwd, env, stdio: 'inherit', timeout: 600000 })
  const lock = JSON.parse(readFileSync(join(cwd, 'package-lock.json')))
  for (const key of expected) {
    const p = packages.find(p => p.name === '@smartmemory/' + key)
    const row = lock.packages['node_modules/' + p.name]
    assert.equal(row.version, version, p.name)
    assert.equal(row.integrity, p.integrity, p.name)
    if (source === 'registry') assert.equal(new URL(row.resolved).origin + '/', registry)
    console.log('Installed matching archive:', p.name, row.version)
  }
  for (const cmd of commands) {
    const executable = join(cwd, 'node_modules', '.bin', cmd)
    const output = execFileSync(executable, ['--version'], { cwd, env, encoding: 'utf8', timeout: 60000 })
    assert.match(output, /(^|\s)v?2\.0\.0(\s|$)/)
    console.log(cmd, output.trim())
  }
}

const home = mkdtempSync(join(tmpdir(), 'test_compose_suite_'))
try {
  smoke(home, 'compose', ['compose-mcp'], ['compose-mcp', 'compose', 'stratum', 'stratum-ui'], ['compose', 'stratum'])
  smoke(home, 'wiki', ['wiki-components'], ['wiki-components'], [])
} finally {
  rmSync(home, { recursive: true, force: true })
}
