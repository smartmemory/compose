// Loaded before a release script in the tests: a clock that does not wait and the registry from the state file.
import timers from 'node:timers/promises'
import { syncBuiltinESMExports } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { registry, scoped } from './suite.mjs'

const path = process.env.TEST_RELEASE_STATE
const read = () => JSON.parse(readFileSync(path))
Date.now = () => read().clock
timers.setTimeout = async delay => {
  const state = read()
  state.clock += delay
  writeFileSync(path, JSON.stringify(state))
}
syncBuiltinESMExports()

globalThis.fetch = async (address, options) => {
  const { origin, pathname, search } = new URL(address)
  const url = origin + pathname
  if (!url.startsWith(registry) || (options.method ?? 'GET') !== 'GET') throw new Error('Unexpected request ' + url)
  const state = read()
  const [, tagsOf] = decodeURIComponent(pathname).match(/^\/-\/package\/(.+)\/dist-tags$/) ?? []
  const [name, file] = tagsOf ? [tagsOf] : decodeURIComponent(url.slice(registry.length)).split('/-/')
  // The listing without write=true can be an old answer.
  const p = (!tagsOf && !file && !search && state.cached || state.packages)[name]
  if (!p) return new Response('', { status: 404 })
  if (file) {
    const version = file.match(/-(\d+\.\d+\.\d+)\.tgz$/)[1]
    const offered = p.versions[version]
    // The file reaches the mirrors after the listing.
    if (offered.visibleAt && offered.visibleAt + (state.fileLag ?? 0) > state.clock) return new Response('', { status: 404 })
    return new Response(readFileSync(offered.path))
  }
  const versions = {}
  for (const [version, offered] of Object.entries(p.versions)) {
    if (offered.visibleAt > state.clock) continue
    const tarball = registry + name + '/-/' + name.slice(scoped('').length) + '-' + version + '.tgz'
    versions[version] = { version, deprecated: offered.deprecated, dist: { integrity: offered.integrity, tarball } }
  }
  const tags = Object.fromEntries(Object.entries(p.tags).filter(([, version]) => versions[version]))
  if (tagsOf) return Response.json(tags)
  return Response.json({ name, versions, 'dist-tags': tags, maintainers: p.maintainers })
}
