// COMP-WORK-CONTROL-1 slice 1.5 fixture: the three real clients, each its own process, over a
// disposable installation. The installation holds the files the package publishes and the
// locally packed Stratum in place of the declared one, so a client finds the evaluator the
// way an installed Compose does. No client is told where the evaluator is.
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, watch } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { packageEvaluator } from '../../lib/work-execution-policy.js'
import { connectForTest } from './connect-for-test.js'
import { dispatchWorkspace } from './work-dispatch-fixture.js'

const REPO = resolve(import.meta.dirname, '../..')
const { resolve: locate } = createRequire(import.meta.url)

// ---------------------------------------------------------------- 1. the packed evaluator
function packed() {
  for (const entry of [process.env.STRATUM_POLICY_BUILD, '@smartmemory/stratum/dist/policy/execution.js'].filter(Boolean)) {
    try { return realpathSync(locate(entry)) } catch { /* next */ }
  }
  return null
}
export const ENTRY = packed()
export const skip = ENTRY ? false : 'No Stratum build with the execution evaluator. Set STRATUM_POLICY_BUILD to its dist/policy/execution.js.'

// ---------------------------------------------------------------- 2. a disposable installation
/** `stratum: false` installs a Stratum package without the evaluator, like an older release. */
export function installation({ stratum = true } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'compose-install-'))), modules = join(dir, 'node_modules')
  const { files } = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'))
  for (const name of ['package.json', ...files.map(f => f.replace('/**', ''))])
    if (!/^(\.claude|dist|skills)/.test(name) && existsSync(join(REPO, name))) cpSync(join(REPO, name), join(dir, name), { recursive: true })
  const shared = locate('express/package.json').split('/express/')[0], scope = '@smartmemory'
  mkdirSync(join(modules, scope), { recursive: true })
  for (const name of readdirSync(shared)) if (name !== scope) symlinkSync(join(shared, name), join(modules, name))
  for (const name of readdirSync(join(shared, scope))) if (name !== 'stratum') symlinkSync(realpathSync(join(shared, scope, name)), join(modules, scope, name))
  const target = join(modules, scope, 'stratum')
  if (stratum) symlinkSync(resolve(dirname(ENTRY), '../..'), target)
  else cpSync(resolve(dirname(ENTRY), '../..'), target, { recursive: true, filter: file => file !== ENTRY && !file.endsWith('/node_modules') })
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) }
}

// ---------------------------------------------------------------- 3. the three clients
const server = `
import express from 'express'
const { attachWorkControlRoutes } = await import(process.cwd() + '/server/work-control-routes.js')
const app = express()
app.use(express.json())
attachWorkControlRoutes(app, { root: process.argv[1], intervalMs: Number(process.argv[2]) })
const listener = app.listen(0, '127.0.0.1', () => process.stdout.write(listener.address().port + '\\n'))
`

/** Clients of one installation. Every child is closed when the test ends, on failure too. */
export function clients(t, install, home) {
  const token = randomBytes(16).toString('hex')
  const env = { HOME: home, TMPDIR: home, PATH: process.env.PATH, COMPOSE_API_TOKEN: token, COMPOSE_NO_PLUGIN_INSTALL: '1', COMPOSE_NO_UPDATE_CHECK: '1' }
  const cli = (operation, root, input = {}) => new Promise((done, reject) => {
    const proc = spawn(process.execPath, ['bin/compose.js', 'work-control', operation, '--root', root], { cwd: install.dir, env, stdio: 'pipe' })
    let out = '', err = ''
    proc.stdout.on('data', data => { out += data })
    proc.stderr.on('data', data => { err += data })
    proc.once('error', reject)
    proc.once('close', status => done({ status, err, body: status === 0 ? JSON.parse(out) : null }))
    proc.stdin.end(JSON.stringify(input))
  })
  const http = async (root, { intervalMs = 0 } = {}) => {
    const proc = spawn(process.execPath, ['--input-type=module', '-e', server, root, String(intervalMs)], { cwd: install.dir, env, stdio: ['ignore', 'pipe', 'pipe'] })
    const closed = new Promise(done => proc.once('close', done)), close = () => { proc.kill(); return closed }
    let err = ''
    t.after(close)
    proc.stderr.on('data', data => { err += data })
    const port = await new Promise((done, reject) => {
      proc.stdout.once('data', data => done(Number(data)))
      proc.once('close', () => reject(Error('listener ended: ' + err)))
    })
    const post = async (operation, body, headers = { 'x-compose-token': token }) => {
      const reply = await fetch('http://127.0.0.1:' + port + '/api/work-control/' + operation,
        { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
      return { status: reply.status, body: await reply.json() }
    }
    return { post, close, warnings: () => err }
  }
  const mcp = async (root, profile = 'orchestrator') => {
    const client = new Client({ name: 'test-work-execution', version: '1' })
    t.after(() => client.close())
    await connectForTest(t, client, new StdioClientTransport({ command: process.execPath, cwd: home, stderr: 'pipe',
      args: [join(install.dir, 'server/compose-mcp.js')], env: { ...env, COMPOSE_TARGET: root, COMPOSE_SESSION_PROFILE: profile } }))
    const call = async (name, args) => {
      const reply = await client.callTool({ name, arguments: args }), { text } = reply.content[0]
      return reply.isError ? { error: text } : { body: JSON.parse(text) }
    }
    return { call, close: () => client.close(), tools: async () => (await client.listTools()).tools }
  }
  return { cli, http, mcp }
}

// ---------------------------------------------------------------- 4. workspace
/** The dispatch workspace with the real evaluator. `be` signs the account in as one person:
 * the host maps the account to a participant and to that participant's session. */
export async function clientWorkspace(t) {
  const { bundleIdForRules } = await import(pathToFileURL(join(ENTRY, '../bundle.js')).href)
  const bundle = { bundle_id: bundleIdForRules([]), workspace_id: 'ws', compiled_at: '2026-12-22T00:00:00.000Z', selector: { status: ['active'] }, rules: [] }
  const w = dispatchWorkspace(t, { bundle, evaluator: packageEvaluator({ entry: ENTRY }) }), { execution } = w.config.app
  const be = actor => {
    const { id } = execution.sessions.find(s => s.participant === actor)
    execution.clientSessions = { [actor]: id }
    return w.as(actor, { session: id })
  }
  const ask = (targets = w.B) => ({ mode: 'execution', work: 'ship-1', change: { op: 'execution', step: 'merge',
    action: { op: 'request_execution', class: 'ordinary', lane: 'example', input: w.source('brief'), targets, merge: w.mergeOf(targets) } } })
  const claim = (origin, repository) => ({ mode: 'execution', work: 'ship-1', change: { op: 'execution', step: 'merge',
    attempt: origin.issuedAttempt.attempt, action: { op: 'claim_dispatch', repository } } })
  const entries = op => w.rows().filter(r => (r.command.change?.action?.op ?? r.command.change?.op) === op)
  return { ...w, be, ask, claim, entries }
}

/** A private backup: the whole workspace, journal and pinned evidence, at another root. */
export function backup(w, name) {
  // The workspace takes its id from the folder name, so the name stays and the parent differs.
  const root = join(w.parent, name, 'ws'), copy = file => cpSync(join(w.dir, file), join(root, '.compose/data/work-control', file))
  cpSync(w.root, root, { recursive: true })
  const journal = join(root, '.compose/data/work-control/events.jsonl')
  return { root, sync: () => copy('policy.json'), journal: () => readFileSync(journal, 'utf8') }
}

/** Resolves when a journal row matches. Woken by the file system, never by a sleep. */
export function written(w, matches) {
  return new Promise(done => {
    const look = () => { try { if (w.rows().some(matches)) { watcher.close(); done() } } catch { /* a row is being written */ } }
    const watcher = watch(w.dir, look)
    look()
  })
}

export const refsOf = remote => execFileSync('git', ['for-each-ref', '--format=%(refname) %(objectname)'], { cwd: remote, encoding: 'utf8' })
