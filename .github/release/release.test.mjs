// The release scripts from draft to latest, with stand-ins for npm, gh and the registry. No network, no key.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { digest, scoped } from './suite.mjs'
import { commit, pack, release } from './fixture.mjs'

const compose = scoped('compose')
const minute = 60000
const uploaded = 'npm publish smartmemory-compose-2.0.1.tgz --tag=release-2-0-1'
const moved = 'npm dist-tag add ' + compose + '@2.0.1 latest'
const removed = 'npm dist-tag rm ' + compose + ' release-2-0-1'

function passes(result) {
  assert.ok(result.ok, result.output)
  return result.output
}
function stops(result, reason) {
  assert.equal(result.ok, false, result.output)
  assert.match(result.output, reason)
}
const publishSteps = [['publish', 'upload'], ['install', 'registry'], ['publish', 'promote'], ['publish', 'verify'], ['install', 'latest']]
const publishAll = r => publishSteps.map(([script, mode]) => passes(r.run(script, [mode]))).join('')

test('Compose alone is checked without a write, then published with one upload and one tag move', t => {
  const r = release(t)
  const check = passes(r.run('publish', ['check'], { RELEASE_ACTION: 'check' }))
  for (const key of ['stratum', 'stratum-ui', 'wiki-components', 'compose-mcp']) {
    assert.match(check, new RegExp('Public on npm: ' + scoped(key) + ' 2.0.0\n'))
  }
  assert.match(check, /Rehearsed @smartmemory\/compose 2\.0\.1/)
  assert.match(passes(r.run('install', ['archives'])), /compose compose 2\.0\.1\nstratum stratum 2\.0\.0/)
  passes(r.run('publish', ['access'], { RELEASE_ACTION: 'check' }))
  assert.deepEqual(r.writes(), [])

  const output = publishAll(r)
  assert.deepEqual(r.writes(), [uploaded, moved, removed])
  assert.doesNotMatch(output, /::warning::/)
  assert.deepEqual(r.state().packages[compose].tags, { latest: '2.0.1', 'suite-2-0-0': '2.0.0' })
  // The unchanged wrapper brings the new Compose once latest has moved.
  assert.ok(r.state().calls.some(call => /^npm install .* @smartmemory\/compose-mcp$/.test(call)))
  // A second run finds everything done.
  publishAll(r)
  assert.equal(r.writes().length, 3)
})

test('several packages are uploaded and promoted in dependency order', t => {
  const r = release(t, { keys: ['wiki-components', 'stratum'] })
  passes(r.run('install', ['archives']))
  publishAll(r)
  assert.deepEqual(r.writes().map(call => call.match(/publish|add|rm/)[0] + (call.includes('stratum') ? ' stratum' : ' wiki')),
    ['publish stratum', 'publish wiki', 'add stratum', 'add wiki', 'rm stratum', 'rm wiki'])
})

test('a slow registry is waited for, up to 15 minutes', t => {
  const r = release(t)
  r.change(state => { state.lag = 9 * minute; state.fileLag = 4 * minute })
  passes(r.run('publish', ['upload']))
  assert.ok(r.minutes() >= 13 && r.minutes() < 14, String(r.minutes()))

  const never = release(t)
  never.change(state => { state.lag = 60 * minute })
  stops(never.run('publish', ['upload']), /after 15 min\. Run the same workflow again/)
  assert.ok(never.minutes() > 14 && never.minutes() <= 15, String(never.minutes()))
  // The version is there but still not shown. The next run does not depend on that.
  never.change(state => { state.lag = 0; state.packages[compose].versions['2.0.1'].visibleAt = state.clock + 5 * minute })
  assert.match(passes(never.run('publish', ['upload'])), /npm already has this version/)
})

test('a temporary tag that the key may not remove is a warning', t => {
  const r = release(t)
  r.change(state => { state.mayRemoveTags = false })
  assert.match(publishAll(r), /::warning::@smartmemory\/compose still shows the temporary tag release-2-0-1\. latest is 2\.0\.1/)
  assert.equal(r.state().packages[compose].tags['release-2-0-1'], '2.0.1')
})

test('the temporary tag is no excuse when latest is wrong', t => {
  const r = release(t)
  passes(r.run('publish', ['upload']))
  stops(r.run('publish', ['verify']), /does not show it yet after 15 min/)
})

test('equal bytes resume, other bytes stop before any write', t => {
  const equal = release(t)
  equal.change(state => {
    state.packages[compose].versions['2.0.1'] = equal.published(equal.paths.compose)
    state.packages[compose].tags['release-2-0-1'] = '2.0.1'
  })
  assert.match(passes(equal.run('publish', ['upload'])), /Already uploaded with equal bytes/)
  assert.deepEqual(equal.writes(), [])

  const other = release(t)
  const bytes = pack(join(other.root, 'public'), 'compose', '2.0.1', { description: 'other' })
  other.change(state => { state.packages[compose].versions['2.0.1'] = other.published(bytes) })
  for (const mode of ['check', 'upload', 'promote', 'verify']) stops(other.run('publish', [mode]), /Different bytes already published/)
  // Listed as equal, but the file that npm hands out is not.
  other.change(state => {
    state.packages[compose].versions['2.0.1'].integrity = other.published(other.paths.compose).integrity
  })
  stops(other.run('publish', ['promote']), /Download mismatch/)
  assert.deepEqual(other.writes(), [])
})

test('an unexpected latest stops every step before a write', t => {
  for (const latest of ['1.9.0', '2.0.2']) {
    const r = release(t)
    r.change(state => {
      state.packages[compose].versions[latest] = r.published(r.paths.compose)
      state.packages[compose].tags.latest = latest
    })
    for (const mode of ['check', 'upload', 'promote', 'verify']) stops(r.run('publish', [mode]), /Review unexpected latest/)
    assert.deepEqual(r.writes(), [])
  }
})

test('a higher version under any tag stops every step, a prerelease does not', t => {
  const r = release(t)
  r.change(state => { state.packages[compose].versions['2.0.2'] = r.published(r.paths.compose) })
  for (const mode of ['check', 'upload', 'promote', 'verify']) {
    stops(r.run('publish', [mode]), /already has the higher version 2\.0\.2 on npm, and latest is 2\.0\.0/)
  }
  assert.deepEqual(r.writes(), [])
  r.change(state => {
    const { versions } = state.packages[compose]
    versions['2.1.0-beta'] = versions['2.0.2']
    delete versions['2.0.2']
  })
  passes(r.run('publish', ['check']))
})

test('a cached listing does not hide a newer release from the move', t => {
  for (const latest of ['2.0.0', '2.0.2']) {
    const r = release(t)
    passes(r.run('publish', ['upload']))
    r.change(state => {
      state.cached = structuredClone(state.packages)
      state.packages[compose].versions['2.0.2'] = r.published(r.paths.compose)
      state.packages[compose].tags.latest = latest
    })
    stops(r.run('publish', ['promote']), latest === '2.0.0' ? /higher version 2\.0\.2/ : /Review unexpected latest .*: 2\.0\.2/)
    assert.deepEqual(r.writes(), [uploaded])
    assert.equal(r.state().packages[compose].tags.latest, latest)
  }
})

test('a higher version that arrives during the move ends the run red', t => {
  const r = release(t)
  passes(r.run('publish', ['upload']))
  r.change(state => { state.uploadedMeanwhile = '2.0.2' })
  const plain = /higher version 2\.0\.2 on npm, and latest is 2\.0\.1\. Somebody has to decide/
  stops(r.run('publish', ['promote']), plain)
  assert.deepEqual(r.writes(), [uploaded, moved])
  // A new start does not hide it either, and moves nothing.
  for (const mode of ['promote', 'verify']) stops(r.run('publish', [mode]), plain)
  assert.deepEqual(r.writes(), [uploaded, moved])
})

test('latest does not move before every version is there', t => {
  const r = release(t, { keys: ['stratum', 'wiki-components'] })
  r.change(state => {
    state.packages[scoped('stratum')].versions['2.0.1'] = r.published(r.paths.stratum)
  })
  stops(r.run('publish', ['promote']), /wiki-components 2\.0\.1: npm does not show it yet/)
  assert.deepEqual(r.writes(), [])
})

test('a pin that is not public or does not match its file stops the check', t => {
  const missing = release(t)
  missing.change(state => { delete state.packages[scoped('stratum')].versions['2.0.0'] })
  stops(missing.run('publish', ['check']), /stratum 2\.0\.0 is not public on npm/)
  const altered = release(t)
  altered.change(state => { state.packages[scoped('stratum-ui')].versions['2.0.0'].path = altered.paths.compose })
  stops(altered.run('publish', ['upload']), /Download mismatch @smartmemory\/stratum-ui/)
  assert.deepEqual(altered.writes(), [])
})

test('another failure of the upload or of an account stops', t => {
  const r = release(t)
  r.change(state => { state.refuse = 'E401' })
  stops(r.run('publish', ['upload']), /E401/)
  r.change(state => { state.refuse = null; state.user = 'somebody' })
  stops(r.run('publish', ['upload']), /does not maintain/)
  assert.equal(Object.keys(r.state().packages[compose].versions).length, 1)
})

test('writes need the publish operation on main', t => {
  const r = release(t)
  for (const env of [{ RELEASE_ACTION: 'check' }, { GITHUB_REF: 'refs/heads/release/2.0.1' },
    { GITHUB_REPOSITORY: 'someone/compose' }, { GITHUB_EVENT_NAME: 'push' }]) {
    for (const mode of ['upload', 'promote']) assert.equal(r.run('publish', [mode], env).ok, false)
  }
  assert.deepEqual(r.writes(), [])
})

test('an installation with other bytes or an old Compose does not pass', t => {
  const r = release(t)
  passes(r.run('publish', ['upload']))
  r.change(state => { state.wrongInstall = 'sha512-other' })
  stops(r.run('install', ['registry']), /AssertionError/)
  // latest has not moved: the wrapper still brings 2.0.0.
  r.change(state => { delete state.wrongInstall })
  stops(r.run('install', ['latest']), /does not show it yet after 15 min/)
})

const draftOf = path => ({
  draft: true, tag_name: 'v2.0.1', target_commitish: commit,
  assets: [{ id: 1, name: 'smartmemory-compose-2.0.1.tgz', state: 'uploaded', digest: 'sha256:' + digest(readFileSync(path)), path }],
})

test('an existing release tag has to point at the verified commit', t => {
  const r = release(t)
  const folder = join(r.root, 'downloaded')
  const other = 'd'.repeat(40)
  const [note, outer] = ['a'.repeat(40), 'b'.repeat(40)]
  const attempt = (tag, tagObjects = {}, tagFailure) => {
    rmSync(folder, { recursive: true, force: true })
    r.change(state => Object.assign(state, { draft: draftOf(r.paths.compose), pushed: [commit], tag, tagObjects, tagFailure }))
    return r.run('download', [], { ARCHIVES: folder })
  }
  const refused = /The tag v2\.0\.1 exists and does not point at the verified Compose revision/
  passes(attempt(null))
  passes(attempt({ type: 'commit', sha: commit }))
  passes(attempt({ type: 'tag', sha: note }, { [note]: { type: 'commit', sha: commit } }))
  passes(attempt({ type: 'tag', sha: outer }, { [outer]: { type: 'tag', sha: note }, [note]: { type: 'commit', sha: commit } }))
  stops(attempt({ type: 'commit', sha: other }), refused)
  stops(attempt({ type: 'tag', sha: note }, { [note]: { type: 'commit', sha: other } }), refused)
  stops(attempt({ type: 'tree', sha: commit }), refused)
  stops(attempt({ type: 'tag', sha: note }, { [note]: { type: 'tag', sha: note } }), refused)
  // A tag object that cannot be read is not a missing tag.
  stops(attempt({ type: 'tag', sha: note }), /Not Found/)
  for (const failure of ['gh: Bad credentials (HTTP 401)', 'gh: rate limit exceeded (HTTP 403)', 'gh: Server Error (HTTP 502)',
    'error connecting to api.github.com', 'gh: 404 was mentioned (HTTP 500)']) {
    stops(attempt(null, {}, failure), new RegExp(failure.replace(/[().]/g, '\\$&')))
    assert.equal(existsSync(folder), false)
  }
})

test('the draft names the version, the commit of a pushed branch and exactly the archives', t => {
  const r = release(t)
  const path = r.paths.compose
  const good = draftOf(path)
  const folder = join(r.root, 'downloaded')
  const attempt = (draft, pushed = [commit]) => {
    rmSync(folder, { recursive: true, force: true })
    r.change(state => { state.draft = { ...good, ...draft }; state.pushed = pushed })
    return r.run('download', [], { ARCHIVES: folder })
  }
  assert.match(passes(attempt({})), /Verified the archives of 2\.0\.1/)
  assert.deepEqual(readFileSync(join(folder, good.assets[0].name)), readFileSync(path))
  stops(attempt({ draft: false }), /Use a draft release/)
  stops(attempt({ tag_name: 'v2.0.0' }), /AssertionError/)
  stops(attempt({ target_commitish: 'main' }), /must target the verified Compose revision/)
  stops(attempt({}, []), /Not Found/)
  stops(attempt({ assets: [...good.assets, { ...good.assets[0], name: 'notes.txt' }] }), /AssertionError/)
  stops(attempt({ assets: [{ ...good.assets[0], path: join(r.root, 'public/smartmemory-compose-2.0.0.tgz') }] }), /Unexpected archive/)
  assert.ok(existsSync(folder))
})

test('every workflow that can publish shares one group and never cancels a running one', () => {
  const folder = new URL('../workflows/', import.meta.url)
  const publishers = readdirSync(folder).filter(name =>
    /NPM_TOKEN|NODE_AUTH_TOKEN|id-token: write|npm publish|dist-tag|publish\.mjs/.test(readFileSync(new URL(name, folder), 'utf8')))
  for (const name of ['beta.yml', 'publish-compose-mcp.yml', 'publish-suite.yml', 'publish.yml']) assert.ok(publishers.includes(name), name)
  for (const name of publishers) {
    const text = readFileSync(new URL(name, folder), 'utf8')
    assert.match(text, /^concurrency:\n  group: compose-suite-publication\n  cancel-in-progress: false\n/m, name)
    assert.equal(text.match(/concurrency:/g).length, 1, name)
  }
})

const workflow = readFileSync(new URL('../workflows/publish-suite.yml', import.meta.url), 'utf8')
const jobs = Object.fromEntries(workflow.split('\njobs:\n')[1].split(/^  (?=[a-z-]+:\n)/m).slice(1)
  .map(text => [text.split(':')[0], text]))

test('a run is green only when every job of the chosen operation succeeded', () => {
  const last = jobs.complete
  const others = Object.keys(jobs).filter(name => name !== 'complete')
  assert.match(last, /^    if: always\(\)$/m)
  assert.deepEqual(last.match(/^    needs: \[(.*)\]$/m)[1].split(', '), others)
  const publishOnly = others.filter(name => jobs[name].includes("\n    if: inputs.operation == 'publish'\n"))
  assert.deepEqual(publishOnly, ['verify-install', 'promote', 'verify-default'])

  // Run the real step with the results that GitHub would fill in.
  const script = last.split('        run: |\n')[1].replace(/^ {10}/gm, '')
  const template = last.match(/RESULTS: >-\n((?: {12}.*\n)+)/)[1].trim().split(/\n\s*/).join(' ')
  const green = (operation, results) => {
    const filled = template.replace(/\$\{\{ needs\.([a-z-]+)\.result \}\}/g, (_, name) => results[name])
    assert.doesNotMatch(filled, /undefined|\$/)
    return spawnSync('bash', ['-e', '-c', script], { env: { PATH: process.env.PATH, RELEASE_ACTION: operation, RESULTS: filled } }).status === 0
  }
  const all = result => Object.fromEntries(others.map(name => [name, result]))
  const checked = { ...all('success'), ...Object.fromEntries(publishOnly.map(name => [name, 'skipped'])) }
  assert.equal(green('check', checked), true)
  assert.equal(green('publish', all('success')), true)
  // Every job is skipped when the run starts from another branch.
  for (const operation of ['check', 'publish']) assert.equal(green(operation, all('skipped')), false)
  assert.equal(green('publish', checked), false)
  assert.equal(green('', all('success')), false)
  for (const result of ['skipped', 'cancelled', 'failure']) {
    for (const name of others) {
      assert.equal(green('publish', { ...all('success'), [name]: result }), false, name + ' ' + result)
      if (!publishOnly.includes(name)) assert.equal(green('check', { ...checked, [name]: result }), false, name + ' ' + result)
    }
  }
})

test('only the jobs that read the draft may write to the repository', () => {
  const access = Object.entries(jobs).map(([name, text]) => [name, /download\.mjs/.test(text), /contents: write/.test(text)])
  for (const [name, readsDraft, mayWrite] of access) assert.equal(mayWrite, readsDraft, name)
  assert.match(workflow, /^permissions: \{\}$/m)
  const beta = readFileSync(new URL('../workflows/beta.yml', import.meta.url), 'utf8')
  assert.doesNotMatch(beta, /contents: write/)
})

test('no job with the npm key installs or runs a package', () => {
  const withKey = Object.keys(jobs).filter(name => jobs[name].includes('secrets.'))
  assert.deepEqual(withKey, ['stage', 'promote'])
  for (const name of withKey) assert.doesNotMatch(jobs[name], /install\.mjs|--test|download-artifact/)
  for (const name of ['stage', 'promote']) assert.match(jobs[name], /download\.mjs/)
  assert.match(jobs.promote, /needs: verify-install\n/)
  assert.match(workflow, /default: check\n/)
})
