// Install the release in empty projects with an empty home, on a machine without npm credentials.
//   archives  before the upload, from the approved files
//   registry  after the upload, by exact version, before latest moves
//   latest    after latest moved, by the names a user types
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { outsidePackages, readSuite, registry, scoped, verifyArchives } from './suite.mjs'
import { confirm, patience, persist, provePublic } from './registry.mjs'

const { ARCHIVES, MANIFEST_SHA256 } = process.env
const source = process.argv[2]
assert(['archives', 'registry', 'latest'].includes(source))
const suite = readSuite(MANIFEST_SHA256)
const packages = verifyArchives(resolve(ARCHIVES), suite)
const outside = await Promise.all(outsidePackages(suite, packages).map(provePublic))
if (source !== 'archives') {
  await Promise.all(packages.map(p => confirm(p, state => source === 'latest' ? state.latest : state.exists)))
}
const released = key => packages.find(p => p.name === scoped(key))
const find = key => released(key) ?? outside.find(p => p.name === scoped(key))

function plan() {
  const projects = []
  if (released('compose')) {
    // npm prefers latest when it satisfies the wrapper's range. Until latest moves, a wrapper that
    // stays as it is would get the older Compose, so the new one is named next to it.
    const alone = released('compose-mcp') || source === 'latest'
    projects.push({
      name: 'compose', direct: alone ? ['compose-mcp'] : ['compose-mcp', 'compose'],
      expected: ['compose-mcp', 'compose', 'stratum', 'stratum-ui'], commands: ['compose', 'stratum'],
    })
  }
  const covered = projects.flatMap(project => project.expected)
  for (const key of ['stratum', 'stratum-ui', 'wiki-components', 'compose-mcp']) {
    if (!released(key) || covered.includes(key)) continue
    projects.push({ name: key, direct: [key], expected: [key], commands: key === 'stratum' ? [key] : [] })
  }
  return projects
}

function inputsOf({ direct, expected }) {
  if (source === 'latest') return direct.map(scoped)
  const exact = key => scoped(key) + '@' + find(key).version
  if (source === 'registry') return direct.map(exact)
  return expected.filter(key => released(key) || direct.includes(key)).map(key => released(key)?.path ?? exact(key))
}

// npm answers from several caches. A version it does not offer yet is waited for, any other failure stops.
function npmInstall(cwd, env, inputs) {
  try {
    execFileSync('npm', [
      'install', '--registry=' + registry, '--ignore-scripts', '--no-fund', '--no-audit',
      '--package-lock=true', '--prefer-online', ...inputs,
    ], { cwd, env, stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8', timeout: 600000 })
    return true
  } catch (error) {
    console.error(error.stderr)
    if (source !== 'archives' && /\b(ETARGET|E404)\b/.test(error.stderr)) return false
    throw error
  }
}

// npm verifies files against the registry. Match its lock entries to the approved bytes.
function matches(lock, key) {
  const p = find(key)
  const paths = Object.keys(lock.packages).filter(path => path.endsWith('node_modules/' + p.name))
  assert(paths.includes('node_modules/' + p.name), p.name + ' was not installed')
  // Only the default version of a package outside the release may have moved on.
  if (source === 'latest' && key === 'compose-mcp' && !released(key)) return true
  const rows = paths.map(path => lock.packages[path])
  if (source === 'latest' && rows.some(row => row.version !== p.version)) return false
  for (const row of rows) {
    assert.equal(row.version, p.version, p.name)
    assert.equal(row.integrity, p.integrity, p.name)
    if (source !== 'archives' || !released(key)) assert.equal(new URL(row.resolved).origin + '/', registry)
  }
  console.log('Installed matching package:', p.name, p.version)
  return true
}

async function smoke(home, project) {
  const cwd = join(home, project.name)
  const env = { HOME: home, PATH: process.env.PATH, CI: '1', COMPOSE_NO_PLUGIN_INSTALL: '1' }
  const budget = source === 'archives' ? 0 : patience
  await persist('Installation of ' + project.name, budget, () => {
    rmSync(cwd, { recursive: true, force: true })
    mkdirSync(cwd)
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'test-release-' + project.name, private: true }))
    if (!npmInstall(cwd, env, inputsOf(project))) return false
    const lock = JSON.parse(readFileSync(join(cwd, 'package-lock.json')))
    return project.expected.every(key => matches(lock, key))
  })
  for (const cmd of project.commands) {
    const executable = join(cwd, 'node_modules', '.bin', cmd)
    const output = execFileSync(executable, ['--version'], { cwd, env, encoding: 'utf8', timeout: 60000 })
    assert(output.split(/\s+/).some(word => word.replace(/^v/, '') === find(cmd).version), cmd + ' reports ' + output)
    console.log(cmd, output.trim())
  }
}

const home = mkdtempSync(join(tmpdir(), 'test_compose_release_'))
try {
  for (const project of plan()) await smoke(home, project)
} finally {
  rmSync(home, { recursive: true, force: true })
}
