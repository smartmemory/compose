// Read the assets of the specific draft that the manifest names, using the repository's GitHub token.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readSuite, verifyArchives } from './suite.mjs'

const { RELEASE_ID, MANIFEST_SHA256, ARCHIVES } = process.env
assert.match(RELEASE_ID ?? '', /^[1-9][0-9]*$/)
const suite = readSuite(MANIFEST_SHA256)
const api = path => JSON.parse(execFileSync('gh', ['api', path]))
const repository = 'repos/smartmemory/compose/'
const endpoint = repository + 'releases/'
const draft = api(endpoint + RELEASE_ID)
assert.equal(draft.draft, true, 'Use a draft release')
assert.equal(draft.tag_name, 'v' + suite.version)
assert.equal(draft.target_commitish, suite.source, 'Draft must target the verified Compose revision')
// The commit may be on a release branch. It has to be in the public repository, not on main.
const commit = api(repository + 'git/commits/' + suite.source)
assert.equal(commit.sha, suite.source, 'Push the verified Compose revision first')
checkTag()
assert.deepEqual(draft.assets.map(a => a.name).sort(), suite.packages.map(p => p.file).sort())

// GitHub ignores the target of a draft when its tag exists. Then the tag decides what is released.
function checkTag() {
  const name = 'v' + suite.version
  let ref
  try {
    ref = api(repository + 'git/ref/tags/' + name)
  } catch (error) {
    // The commit was just read from the same repository, so this answer means that there is no such tag.
    // Any other failure says nothing about the tag and stops the run.
    if (error.status === 1 && /^gh: .*\(HTTP 404\)$/m.test(String(error.stderr))) return
    throw error
  }
  assert.equal(ref.ref, 'refs/tags/' + name)
  let { object } = ref
  // An annotated tag points at a commit or at another tag.
  for (let depth = 0; object.type === 'tag' && depth < 5; depth++) object = api(repository + 'git/tags/' + object.sha).object
  assert(object.type === 'commit' && object.sha === suite.source,
    'The tag ' + name + ' exists and does not point at the verified Compose revision')
}

mkdirSync(ARCHIVES, { mode: 0o700 })
for (const { file, sha } of suite.packages) {
  const asset = draft.assets.find(a => a.name === file)
  assert.equal(asset.state, 'uploaded')
  if (asset.digest) assert.equal(asset.digest, 'sha256:' + sha)
  const bytes = execFileSync('gh', [
    'api', endpoint + 'assets/' + asset.id, '-H', 'Accept: application/octet-stream',
  ], { maxBuffer: 32 * 1024 * 1024 })
  writeFileSync(join(ARCHIVES, file), bytes, { flag: 'wx' })
}
verifyArchives(ARCHIVES, suite)
console.log('Verified the archives of ' + suite.version + ' from Compose ' + suite.source + ':', suite.packages.map(p => p.file).join(', '))
