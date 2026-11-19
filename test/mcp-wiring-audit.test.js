import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
  const previousPort = process.env.COMPOSE_PORT
  process.env.COMPOSE_PORT = '1'
  t.after(() => {
    if (previousPort === undefined) delete process.env.COMPOSE_PORT
    else process.env.COMPOSE_PORT = previousPort
  })
  return { root, dataDir, inProject: fn => withProjectContext(prepareProject(root), fn) }
}

for (const [name, handler] of [
  ['get_vision_items', toolGetVisionItems],
  ['get_phase_summary', toolGetPhasesSummary],
  ['get_blocked_items', toolGetBlockedItems],
  ['get_pending_gates', () => toolGetPendingGates({ itemId: 'fixture' })],
]) {
  test(`${name} raises when the vision store contains invalid JSON`, t => {
    const { dataDir, inProject } = fixture(t)
    writeFileSync(join(dataDir, 'vision-state.json'), '{')
    assert.throws(() => inProject(() => handler({})), /Cannot read vision store.*vision-state\.json/)
  })
}

test('an absent enabled vision store raises instead of reporting no items', t => {
  const { inProject } = fixture(t)
  assert.throws(() => inProject(() => toolGetVisionItems({})), /vision-state\.json.*ENOENT/)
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
