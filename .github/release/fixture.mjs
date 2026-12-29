// A release of small archives, a registry in one file, and stand-ins for npm and gh.
// The release scripts run unchanged. Nothing here reaches the network or needs a key.
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { digest, integrityOf, scoped } from './suite.mjs'

const here = import.meta.dirname
export const commit = 'c'.repeat(40)
const minute = 60000

const needs = {
  compose: { dependencies: { [scoped('stratum')]: '2.0.0', [scoped('stratum-ui')]: '2.0.0' },
    devDependencies: { [scoped('wiki-components')]: '2.0.0' } },
  'compose-mcp': { dependencies: { [scoped('compose')]: '^2.0.0' } },
}

export function pack(folder, key, version, { stamp = { commit, uncommitted: false }, ...changes } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'test_release_pack_'))
  try {
    mkdirSync(join(work, 'package'))
    const meta = { name: scoped(key), version, publishConfig: { access: 'public' }, ...needs[key], ...changes }
    writeFileSync(join(work, 'package/package.json'), JSON.stringify(meta))
    if (key === 'compose') writeFileSync(join(work, 'package/.compose-release.json'), JSON.stringify(stamp))
    const path = join(folder, 'smartmemory-' + key + '-' + version + '.tgz')
    execFileSync('tar', ['-czf', path, '-C', work, 'package'], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
    return path
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

export const manifestOf = (paths, version = '2.0.1', latest = '2.0.0') => ({
  version,
  tag: 'release-' + version.replaceAll('.', '-'),
  sources: { compose: commit },
  packages: Object.fromEntries(Object.entries(paths).map(([key, path]) =>
    [scoped(key), { latest, sha256: digest(readFileSync(path)) }])),
  ...(paths.compose && !paths['compose-mcp'] ? { alongside: { [scoped('compose-mcp')]: '2.0.0' } } : {}),
})

// Compose 2.0.1 next to the four public 2.0.0 packages it works with.
export function release(t, { archive = {}, keys = ['compose'] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'test_release_'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const folder of ['tool', 'archives', 'public', 'bin']) mkdirSync(join(root, folder))
  for (const file of ['suite', 'registry', 'publish', 'install', 'download']) {
    copyFileSync(join(here, file + '.mjs'), join(root, 'tool', file + '.mjs'))
  }
  const statePath = join(root, 'state.json')
  for (const name of ['npm', 'gh']) {
    const command = join(root, 'bin', name)
    writeFileSync(command, '#!/bin/sh\nexec "' + process.execPath + '" "' + join(here, 'fixture-commands.mjs') +
      '" "' + statePath + '" ' + name + ' "$@"\n')
    chmodSync(command, 0o755)
  }

  const save = value => writeFileSync(statePath, JSON.stringify(value))
  const state = () => JSON.parse(readFileSync(statePath))
  const change = edit => { const value = state(); edit(value); save(value) }
  const published = path => ({ path, integrity: integrityOf(readFileSync(path)), visibleAt: 0 })
  const packages = {}
  for (const key of ['stratum', 'stratum-ui', 'wiki-components', 'compose', 'compose-mcp']) {
    packages[scoped(key)] = {
      versions: { '2.0.0': published(pack(join(root, 'public'), key, '2.0.0')) },
      tags: { latest: '2.0.0', 'suite-2-0-0': '2.0.0' }, maintainers: [{ name: 'releaser' }],
    }
  }
  save({ clock: 0, lag: 0, mayRemoveTags: true, packages, calls: [], draft: null })

  const paths = Object.fromEntries(keys.map(key => [key, pack(join(root, 'archives'), key, '2.0.1', archive)]))
  const manifest = manifestOf(paths)
  let sha
  const writeManifest = () => {
    const bytes = JSON.stringify(manifest)
    writeFileSync(join(root, 'tool/manifest.json'), bytes)
    sha = digest(bytes)
  }
  writeManifest()

  function run(script, args = [], env = {}) {
    const result = spawnSync(process.execPath, [
      '--import', join(here, 'fixture-network.mjs'), join(root, 'tool', script + '.mjs'), ...args,
    ], {
      encoding: 'utf8', timeout: 120000,
      env: {
        PATH: join(root, 'bin') + ':' + process.env.PATH, HOME: root, TMPDIR: tmpdir(), TEST_RELEASE_STATE: statePath,
        ARCHIVES: join(root, 'archives'), MANIFEST_SHA256: sha, RELEASE_ACTION: 'publish', RELEASE_ID: '7',
        GITHUB_REPOSITORY: 'smartmemory/compose', GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch',
        ...env,
      },
    })
    return { ok: result.status === 0, output: result.stdout + result.stderr }
  }
  const writes = () => state().calls.filter(call => /^npm (publish(?!.*--dry-run)|dist-tag)/.test(call))
    .map(call => call.replace(/ --registry.*|(?<= )\S*\/(?=smartmemory-)/g, '').replace(/ --access=public| --json/g, ''))
  return { root, paths, manifest, writeManifest, state, change, published, run, writes, minutes: () => state().clock / minute }
}
