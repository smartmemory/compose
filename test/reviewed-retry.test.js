// Finding 3: after a conclusive refusal, a separately authorized retry must be possible through the routes.
import test from 'node:test'
import assert from 'node:assert/strict'
import { localHost, reviewedProject } from './helpers/reviewed-start.js'
import { client } from './helpers/reviewed-http.js'
import { permitAgain, preview } from './helpers/reviewed-execution.js'
import { privateLaunchReceipt } from '../lib/roadmap-launch-receipts.js'
import { startReviewed } from '../lib/reviewed-start.js'

async function overRoutes(t, mode) {
  const p = await reviewedProject(t), host = localHost(p, mode)
  const routes = await client(t, p, host)
  const go = async () => {
    const shown = await routes.post('preview', routes.target)
    assert.equal(shown.status, 200, JSON.stringify(shown.body))
    const { request, digest, expires } = shown.body.summary
    const answer = await routes.post('start', { ...routes.target, request, digest, expires })
    return { shown: shown.body.summary, answer, request }
  }
  return { p, host, go }
}

/** The cause goes away, the executor works again, and the owner issues a new permission and reservation. */
async function freshPermission(p, host) {
  await permitAgain(p)
  host.execute = localHost(p).execute // also writes a new reservation for the new attempt
}

async function refusedOnce(t) {
  const world = await overRoutes(t, 'refuse')
  const first = await world.go()
  assert.equal(first.answer.body.state, 'refused', JSON.stringify(first.answer.body))
  assert.deepEqual(world.p.starts(), [])
  await freshPermission(world.p, world.host)
  return { ...world, first }
}

test('control: a second attempt and permission on the same assignment can start when nothing was refused before', async t => {
  const { p, host, go } = await overRoutes(t, 'normal')
  await freshPermission(p, host)
  const { answer } = await go()
  assert.equal(answer.body.state, 'accepted', JSON.stringify(answer.body))
  assert.equal(p.starts().length, 1)
})

test('control: after a refusal the checked library path starts when the refused request is named as retryOf', async t => {
  const { p, first } = await refusedOnce(t)
  const host = localHost(p)
  p.summary.request = crypto.randomUUID()
  p.summary.retryOf = first.request
  const started = await startReviewed(p.root, preview(p, host), host)
  assert.equal(started.state, 'accepted', JSON.stringify(started))
  assert.equal(privateLaunchReceipt(p.root, p.summary.request).retryOf, first.request)
  assert.equal(p.starts().length, 1)
})

test('a freshly authorized retry of a refused start is accepted through preview and start', async t => {
  const { p, go, first } = await refusedOnce(t)
  const second = await go()
  assert.equal(second.shown.retryOf, first.request)
  assert.equal(second.answer.status, 200, JSON.stringify(second.answer.body))
  assert.equal(second.answer.body.state, 'accepted', JSON.stringify(second.answer.body))
  assert.equal(privateLaunchReceipt(p.root, second.request).retryOf, first.request)
  assert.equal(p.starts().length, 1)
})

test('a refusal does not authorize a repeat preview on the old grant', async t => {
  const {p,host,go} = await overRoutes(t,'refuse')
  assert.equal((await go()).answer.body.state,'refused')
  const routes = await client(t,p,host)
  const repeated = await routes.post('preview',routes.target)
  assert.equal(repeated.status,409)
  assert.match(repeated.body.error,/fresh/)
  assert.deepEqual(p.starts(),[])
})
