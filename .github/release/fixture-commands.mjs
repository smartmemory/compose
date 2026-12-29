// Stand-ins for the few npm and gh commands of the release scripts. They only change the state file.
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { integrityOf, registry, scoped } from './suite.mjs'

const [statePath, command, ...args] = process.argv.slice(2)
const state = JSON.parse(readFileSync(statePath))
const save = () => writeFileSync(statePath, JSON.stringify(state))
const metaOf = path => JSON.parse(execFileSync('tar', ['-xOf', path, 'package/package.json']))
function fail(message) {
  save()
  console.error(message)
  process.exit(1)
}
state.calls.push([command, ...args].join(' '))

function publish(path) {
  const { name, version } = metaOf(path)
  const integrity = integrityOf(readFileSync(path))
  const p = state.packages[name]
  if (!args.includes('--dry-run')) {
    if (state.refuse) fail('npm error code ' + state.refuse)
    if (p.versions[version]) fail('npm error code E403\nnpm error You cannot publish over the previously published versions: ' + version)
    p.versions[version] = { path, integrity, visibleAt: state.clock + state.lag }
    p.tags[args.find(arg => arg.startsWith('--tag=')).slice(6)] = version
  }
  console.log(JSON.stringify({ [name]: { name, version, integrity } }))
}

function distTag([action, target, tag]) {
  const name = target.replace(/(.)@.*/, '$1')
  if (action === 'add') {
    state.packages[name].tags[tag] = target.slice(name.length + 1)
    // Another publisher in the same moment. The cached listing shows the move but not the other version.
    if (state.uploadedMeanwhile) {
      state.cached = structuredClone(state.packages)
      const { versions } = state.packages[name]
      versions[state.uploadedMeanwhile] = { ...Object.values(versions)[0], visibleAt: state.clock }
    }
  } else {
    if (!state.mayRemoveTags) fail('npm error code E403')
    delete state.packages[name].tags[tag]
  }
}

// As npm does: the default version when it satisfies the range, else the highest that does.
function pick(name, range) {
  const p = state.packages[name]
  const visible = Object.keys(p.versions).filter(version => p.versions[version].visibleAt <= state.clock).sort()
  const fits = version => range === '' || range === version || (range[0] === '^' && version >= range.slice(1))
  const version = fits(p.tags.latest) ? p.tags.latest : visible.filter(fits).at(-1)
  if (!visible.includes(version)) fail('npm error code ETARGET\nnpm error No matching version for ' + name + '@' + range)
  return { version, path: p.versions[version].path, resolved: registry + 'package.tgz' }
}

function install(inputs) {
  const lock = { packages: {} }
  const place = (at, name, { path, version, resolved }) => {
    lock.packages[at] = { version, resolved, integrity: state.wrongInstall ?? integrityOf(readFileSync(path)) }
    return { name, path }
  }
  const queue = inputs.map(input => {
    if (input.endsWith('.tgz')) {
      const { name, version } = metaOf(input)
      return place('node_modules/' + name, name, { path: input, version, resolved: 'file:' + input })
    }
    const [, name, range = ''] = input.match(/^(@[^@]+)(?:@(.*))?$/)
    return place('node_modules/' + name, name, pick(name, range))
  })
  for (const { name, path } of queue) {
    for (const [other, range] of Object.entries(metaOf(path).dependencies ?? {})) {
      const root = lock.packages['node_modules/' + other]
      if (root && (range === root.version || (range[0] === '^' && root.version >= range.slice(1)))) continue
      queue.push(place((root ? 'node_modules/' + name + '/' : '') + 'node_modules/' + other, other, pick(other, range)))
    }
  }
  mkdirSync('node_modules/.bin', { recursive: true })
  for (const key of ['compose', 'stratum']) {
    const row = lock.packages['node_modules/' + scoped(key)]
    if (!row) continue
    writeFileSync('node_modules/.bin/' + key, '#!/bin/sh\necho ' + key + ' ' + row.version + '\n')
    chmodSync('node_modules/.bin/' + key, 0o755)
  }
  writeFileSync('package-lock.json', JSON.stringify(lock))
}

function gh([, path]) {
  const { draft } = state
  if (path.includes('/git/commits/')) {
    const sha = path.split('/').at(-1)
    if (!state.pushed.includes(sha)) fail('gh: Not Found (HTTP 404)')
    return console.log(JSON.stringify({ sha }))
  }
  if (path.includes('/git/ref/tags/')) {
    if (state.tagFailure) fail(state.tagFailure)
    if (!state.tag) fail('gh: Not Found (HTTP 404)')
    return console.log(JSON.stringify({ ref: 'refs/tags/' + path.split('/').at(-1), object: state.tag }))
  }
  if (path.includes('/git/tags/')) {
    const object = state.tagObjects[path.split('/').at(-1)]
    if (!object) fail('gh: Not Found (HTTP 404)')
    return console.log(JSON.stringify({ object }))
  }
  if (!path.includes('/assets/')) return console.log(JSON.stringify(draft))
  process.stdout.write(readFileSync(draft.assets.find(asset => asset.id === Number(path.split('/').at(-1))).path))
}

if (command === 'gh') gh(args)
else if (args[0] === 'whoami') console.log(state.user ?? 'releaser')
else if (args[0] === 'publish') publish(args[1])
else if (args[0] === 'dist-tag') distTag(args.slice(1))
else if (args[0] === 'install') install(args.slice(1).filter(arg => !arg.startsWith('--')))
else fail('Unexpected command ' + args.join(' '))
save()
