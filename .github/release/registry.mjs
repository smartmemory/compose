// Read the public registry without npm credentials. Never replace an existing version.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { digest, registry, tag, version } from './suite.mjs'

export function releaseState(p, metadata) {
  assert.equal(metadata.name, p.name)
  const tags = metadata['dist-tags']
  assert([p.latest, version].includes(tags.latest), 'Review unexpected latest for ' + p.name)
  assert([undefined, version].includes(tags[tag]), 'Staging tag occupied on ' + p.name)
  const offered = metadata.versions[version]
  if (!offered) {
    assert(tags.latest !== version && !tags[tag], 'Tag has no matching version on ' + p.name)
    return { exists: false, latest: false, staged: false }
  }
  assert.equal(offered.version, version)
  assert.equal(offered.dist.integrity, p.integrity, 'Different bytes already published for ' + p.name)
  assert(!offered.deprecated, 'Refusing to promote a deprecated package')
  return { exists: true, latest: tags.latest === version, staged: tags[tag] === version }
}

export function transientRead(error) {
  return error.name === 'TimeoutError' ||
    ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT',
      'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(error.cause?.code)
}

async function get(url, accept) {
  // A new version may be listed before its tarball has reached every mirror.
  // Only retry a read. A conflicting tag, digest or version always stops the run.
  const delays = [2000, 5000, 10000, 20000, 30000]
  for (let i = 0; ; i++) {
    try {
      const response = await fetch(url, {
        headers: { accept, 'cache-control': 'no-cache' },
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      })
      if (response.ok) return Buffer.from(await response.arrayBuffer())
      await response.body?.cancel()
      if (i === delays.length || ![404, 429, 500, 502, 503, 504].includes(response.status)) {
        throw new Error(url + ' returned ' + response.status)
      }
    } catch (error) {
      if (i === delays.length || !transientRead(error)) throw error
    }
    await wait(delays[i])
  }
}

// Compare the registry's actual downloadable file with the acceptance receipt, too.
export async function inspect(p) {
  const url = registry + p.name.replace('/', '%2f')
  const response = await get(url, 'application/vnd.npm.install-v1+json')
  const metadata = JSON.parse(response.toString('utf8'))
  const state = releaseState(p, metadata)
  if (state.exists) {
    const archive = new URL(metadata.versions[version].dist.tarball)
    assert.equal(archive.origin + '/', registry)
    const data = await get(archive, 'application/octet-stream')
    assert.equal(digest(data), p.sha, 'Download mismatch ' + p.name)
  }
  console.log(p.name, JSON.stringify(state))
  return state
}

export function isMaintainer(p, metadata, user) {
  assert.equal(metadata.name, p.name)
  return Boolean(user) && (metadata.maintainers ?? []).some(m => m.name === user)
}

// The short metadata that inspect reads does not name the maintainers.
export async function requireMaintainer(p, user) {
  const response = await get(registry + p.name.replace('/', '%2f'), 'application/json')
  assert(isMaintainer(p, JSON.parse(response.toString('utf8')), user), 'Account does not maintain ' + p.name)
}

// Retry reads only. An interrupted release resumes from the verified registry state.
export async function confirm(p, expected) {
  for (const delay of [0, 2000, 5000, 10000, 20000, 30000, 45000]) {
    await wait(delay)
    const state = await inspect(p)
    if (expected(state)) return
  }
  throw new Error('Registry has not confirmed the change for ' + p.name)
}
