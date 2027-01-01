// Read the public registry without npm credentials. Never replace an existing version.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { digest, integrityOf, isNewer, isPlain, registry } from './suite.mjs'

// npm has needed more than six minutes to show an uploaded version.
export const patience = 15 * 60 * 1000
const brief = 60 * 1000

export function releaseState(p, metadata) {
  assert.equal(metadata.name, p.name)
  const tags = metadata['dist-tags']
  assert([p.latest, p.version].includes(tags.latest), 'Review unexpected latest for ' + p.name + ': ' + tags.latest)
  const higher = Object.keys(metadata.versions).filter(isPlain).find(version => isNewer(version, p.version))
  assert(!higher, p.name + ' already has the higher version ' + higher + ' on npm, and latest is ' + tags.latest +
    '. Somebody has to decide which version latest should name.')
  assert([undefined, p.version].includes(tags[p.tag]), 'Staging tag occupied on ' + p.name)
  const offered = metadata.versions[p.version]
  if (!offered) {
    assert(tags.latest !== p.version && !tags[p.tag], 'Tag has no matching version on ' + p.name)
    return { exists: false, latest: false, staged: false }
  }
  assert.equal(offered.version, p.version)
  assert.equal(offered.dist.integrity, p.integrity, 'Different bytes already published for ' + p.name)
  assert(!offered.deprecated, 'Refusing to promote a deprecated package')
  return { exists: true, latest: tags.latest === p.version, staged: tags[p.tag] === p.version }
}

export function transientRead(error) {
  return error.name === 'TimeoutError' ||
    [404, 429, 500, 502, 503, 504].includes(error.status) ||
    ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT',
      'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(error.cause?.code)
}

// Repeat a read until it gives a result. A new version may be listed before its tarball has
// reached every mirror. A conflicting tag, digest or version always stops the run.
export async function persist(what, budget, read) {
  const end = Date.now() + budget
  for (let pause = 2000; ; pause = Math.min(pause * 2, 30000)) {
    let reason = 'npm does not show it yet'
    try {
      const result = await read()
      if (result) return result
    } catch (error) {
      if (!transientRead(error)) throw error
      reason = error.message
    }
    if (Date.now() + pause > end) {
      throw new Error(what + ': ' + reason + ' after ' + Math.round(budget / 60000) +
        ' min. Run the same workflow again with the same inputs to resume.')
    }
    console.log('Waiting for npm.', what + ':', reason)
    await wait(pause)
  }
}

async function get(url, accept) {
  const response = await fetch(url, {
    headers: { accept, 'cache-control': 'no-cache' },
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  })
  if (response.ok) return Buffer.from(await response.arrayBuffer())
  await response.body?.cancel()
  throw Object.assign(new Error(url + ' returned ' + response.status), { status: response.status })
}

const escaped = name => name.replace('/', '%2f')

async function metadataOf(name, accept, query = '') {
  const metadata = JSON.parse((await get(registry + escaped(name) + query, accept)).toString('utf8'))
  assert.equal(metadata.name, name)
  return metadata
}

// The metadata that npm install reads.
const installMetadata = name =>
  metadataOf(name, 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*')

async function download(offered) {
  const archive = new URL(offered.dist.tarball)
  assert.equal(archive.origin + '/', registry)
  return get(archive, 'application/octet-stream')
}

// A registry listing on its own cannot confirm which archive a consumer receives.
export function publicationReceipt(p, metadata, bytes) {
  assert(releaseState(p, metadata).exists, p.name + ' is not published')
  assert.equal(digest(bytes), p.sha, 'Download mismatch ' + p.name)
  return { registry, package: p.name, version: p.version, checksum: p.sha }
}

// Keep the per-archive observation separate from the state of the default tag.
async function look(p) {
  const metadata = await installMetadata(p.name)
  const state = releaseState(p, metadata)
  if (state.exists) {
    const receipt = publicationReceipt(p, metadata, await download(metadata.versions[p.version]))
    console.log('Verified publication', JSON.stringify(receipt))
  }
  return state
}

// Wait for a change to become visible. An interrupted release resumes from the verified registry state.
export async function confirm(p, expected, budget = patience) {
  const state = await persist(p.name + ' ' + p.version, budget, async () => {
    const current = await look(p)
    return expected(current) && current
  })
  console.log(p.name, p.version, JSON.stringify(state))
  return state
}

// The state for the decision to move latest, and for the check after it. The listing that installations
// read can be a cached answer, several minutes old. With write=true the registry itself answers.
// The tags have an address of their own and are read last, as close to the move as possible.
// npm has no conditional write: a change between this read and the move cannot be prevented, only found.
export async function confirmUncached(p, expected) {
  return persist(p.name + ' ' + p.version, patience, async () => {
    const metadata = await metadataOf(p.name, 'application/json', '?write=true')
    const listed = releaseState(p, metadata)
    if (!listed.exists) return false
    const tags = await get(registry + '-/package/' + escaped(p.name) + '/dist-tags?write=true', 'application/json')
    const tagged = releaseState(p, { ...metadata, 'dist-tags': JSON.parse(tags.toString('utf8')) })
    const state = { ...tagged, latest: listed.latest && tagged.latest }
    return expected(state) && state
  })
}

export const inspect = p => confirm(p, () => true, brief)

// A pin to a version outside the release counts only when everybody can download it.
export async function provePublic({ name, version }) {
  return persist(name + ' ' + version, brief, async () => {
    const offered = (await installMetadata(name)).versions[version]
    assert(offered, name + ' ' + version + ' is not public on npm')
    const integrity = integrityOf(await download(offered))
    assert.equal(offered.dist.integrity, integrity, 'Download mismatch ' + name)
    console.log('Public on npm:', name, version)
    return { name, version, integrity }
  })
}

export function isMaintainer(p, metadata, user) {
  assert.equal(metadata.name, p.name)
  return Boolean(user) && (metadata.maintainers ?? []).some(m => m.name === user)
}

// The short metadata that inspect reads does not name the maintainers.
export async function requireMaintainer(p, user) {
  const metadata = await persist(p.name, brief, () => metadataOf(p.name, 'application/json'))
  assert(isMaintainer(p, metadata, user), 'Account does not maintain ' + p.name)
}
