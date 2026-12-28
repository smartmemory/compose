import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import express from 'express'
import {
  toolGetBlockedItems, toolGetCurrentSession, toolGetPendingGates,
  toolGetPhasesSummary, toolGetVisionItems,
} from '../server/compose-mcp-tools.js'
import { prepareProject, withProjectContext } from '../server/project-root.js'
import { attachSessionRoutes } from '../server/session-routes.js'
import { SessionManager } from '../server/session-manager.js'
import { VisionStore } from '../server/vision-store.js'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'compose-mcp-wiring-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dataDir = join(root, '.compose/data')
  mkdirSync(dataDir, { recursive: true })
  const ownerQueue = join(root, 'owner-queue.jsonl')
  writeFileSync(ownerQueue, '')
  for (const [name, value] of Object.entries({ COMPOSE_PORT: '1', COMPOSE_OWNER_QUEUE_FILE: ownerQueue })) {
    const previous = process.env[name]
    process.env[name] = value
    t.after(() => {
      if (previous === undefined) delete process.env[name]
      else process.env[name] = previous
    })
  }
  return { root, dataDir, ownerQueue, inProject: fn => withProjectContext(prepareProject(root), fn) }
}

for (const [name, handler] of [
  ['get_vision_items', toolGetVisionItems],
  ['get_phase_summary', toolGetPhasesSummary],
  ['get_blocked_items', toolGetBlockedItems],
]) {
  test(`${name} raises when the vision store contains invalid JSON`, t => {
    const { dataDir, inProject } = fixture(t)
    writeFileSync(join(dataDir, 'vision-state.json'), '{')
    assert.throws(() => inProject(() => handler({})), /Cannot read vision store.*vision-state\.json/)
  })
}

test('an absent enabled vision store is empty for all four tools', t => {
  const { inProject, ownerQueue } = fixture(t)
  assert.deepEqual(inProject(() => toolGetVisionItems({})), { count: 0, returned: 0, items: [] })
  assert.deepEqual(inProject(() => toolGetPhasesSummary({})),
    { phase: 'all', total: 0, byStatus: {}, byType: {}, avgConfidence: null })
  assert.deepEqual(inProject(() => toolGetBlockedItems()), { count: 0, blocked: [] })
  assert.deepEqual(inProject(() => toolGetPendingGates()),
    { count: 0, gates: [], owner_gates: { count: 0, file: ownerQueue } })
})

test('get_pending_gates lists a replacement and a parallel run but leaves the old round in history', t => {
  const { dataDir, inProject } = fixture(t)
  const file = join(dataDir, 'vision-state.json')
  const review = { itemId: 'fixture', flowId: 'design-A', stepId: 'review', status: 'pending', createdAt: new Date().toISOString() }
  const gates = [
    { ...review, id: 'original', round: 1 },
    { ...review, id: 'replacement', round: 2 },
    { ...review, id: 'parallel', flowId: 'other', round: 1 },
  ]
  const saved = JSON.stringify({ items: [], connections: [], gates })
  writeFileSync(file, saved)
  for (const args of [{}, { itemId: 'fixture' }]) {
    const result = inProject(() => toolGetPendingGates(args))
    assert.equal(result.count, 2)
    assert.deepEqual(result.gates.map(g => g.id), ['replacement', 'parallel'])
  }
  assert.equal(readFileSync(file, 'utf8'), saved)
})

test('get_pending_gates still lists owner gates when the vision store fails', t => {
  const { dataDir, inProject, ownerQueue } = fixture(t)
  const visionFile = join(dataDir, 'vision-state.json')
  writeFileSync(ownerQueue, JSON.stringify({
    id: 'WIRE-ASK', status: 'open', text: 'Choose a fixture option', ts: Date.now() / 1000,
  }) + '\n')
  writeFileSync(visionFile, '{')

  for (const args of [{}, { itemId: 'fixture' }]) {
    const result = inProject(() => toolGetPendingGates(args))
    assert.equal(result.count, 1)
    assert.deepEqual(result.gates.map(g => g.id), ['owner:WIRE-ASK'])
    assert.deepEqual(result.owner_gates, { count: 1, file: ownerQueue })
    assert.equal(result.vision_store.unreadable, true)
    assert.ok(result.vision_store.error.startsWith(`Cannot read vision store at ${visionFile}:`))
  }
})

test('a non-ENOENT vision file read failure names the file', t => {
  const { dataDir, inProject } = fixture(t)
  mkdirSync(join(dataDir, 'vision-state.json'))
  assert.throws(() => inProject(() => toolGetVisionItems({})), /vision-state\.json.*EISDIR/)
})

test('a readable empty vision store reports zero items', t => {
  const { dataDir, inProject } = fixture(t)
  writeFileSync(join(dataDir, 'vision-state.json'), '{"items":[],"connections":[],"gates":[]}')
  assert.deepEqual(inProject(() => toolGetVisionItems({})), { count: 0, returned: 0, items: [] })
})

test('get_current_session raises on corrupt session history', async t => {
  const { dataDir, inProject } = fixture(t)
  writeFileSync(join(dataDir, 'sessions.json'), '{')
  await assert.rejects(inProject(() => toolGetCurrentSession()), /Cannot read session history.*sessions\.json/)
})

test('get_current_session can report no sessions in a fresh workspace', async t => {
  const { inProject } = fixture(t)
  assert.equal((await inProject(() => toolGetCurrentSession())).session, null)
})

test('get_current_session raises on a scoped transport failure', async t => {
  const { inProject } = fixture(t)
  await assert.rejects(inProject(() => toolGetCurrentSession({ featureCode: 'N4-SESSION-1' })),
    /Cannot reach.*session API.*ECONNREFUSED/)
})

test('get_current_session raises the session API error for corrupt scoped history', async t => {
  const { dataDir, inProject } = fixture(t)
  const sessionsFile = join(dataDir, 'sessions.json')
  writeFileSync(sessionsFile, '{')
  const app = express()
  attachSessionRoutes(app, { sessionManager: new SessionManager({ sessionsFile }), store: new VisionStore(dataDir) })
  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  t.after(() => server.close())
  process.env.COMPOSE_PORT = String(server.address().port)
  await assert.rejects(inProject(() => toolGetCurrentSession({ featureCode: 'N4-SESSION-1' })),
    /session API.*HTTP 500.*Cannot read session history.*sessions\.json/)
})
