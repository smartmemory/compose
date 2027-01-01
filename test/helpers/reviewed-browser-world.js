// A browser's view of one disposable reviewed project: the packaged page from this checkout's server, with the
// execution and launch routes answered by an isolated API that has a reviewed host. No launcher or provider is real.
import { spawn } from 'node:child_process'
import { createServer, request as forward } from 'node:http'
import { once } from 'node:events'
import { localHost, reviewedProject } from './reviewed-start.js'
import { reviewedHttp } from './reviewed-http.js'
import { flowEnv, makeSandbox, pickPort, stopAll, REPO } from '../../scripts/flows/flow-env.mjs'

const ISOLATED = /^\/api\/(roadmap\/execution|launch)(\/|\?|$)/

async function listen(server, port) {
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
}

/** Keep the start and recover service responses intact. The test can take its own host off line. */
export async function reviewedWorld(mode = 'lost', options = {}) {
  const cleanups = [], t = { after: (fn) => cleanups.push(fn) }
  const world = { sent: [] }
  let child, front, api, sandbox
  world.stop = async () => {
    stopAll(child)
    for (const server of [front, api]) { server?.closeAllConnections?.(); server?.close() }
    sandbox?.remove()
    for (const fn of cleanups.reverse()) await fn()
  }
  try {
    const p = await reviewedProject(t, options)
    const host = localHost(p, mode)
    const isolated = reviewedHttp(p, host)
    const canRead = host.canRead
    world.allowLookup = enabled => { host.canRead = enabled ? canRead : () => false }
    const taken = new Set()
    const apiPort = await pickPort(taken), serverPort = await pickPort(taken), agentPort = await pickPort(taken)
    const frontPort = await pickPort(taken)
    api = createServer(isolated.app)
    await listen(api, apiPort)
    sandbox = makeSandbox('reviewed-browser')
    const env = flowEnv(sandbox, { ...process.env, COMPOSE_TARGET: p.root, PORT: String(serverPort), AGENT_PORT: String(agentPort),
      COMPOSE_HOST: '127.0.0.1', COMPOSE_PACKAGED_UI: '1' })
    child = spawn(process.execPath, ['server/index.js'], { cwd: REPO, env, stdio: ['ignore', 'ignore', 'pipe'] })
    let log = ''
    child.stderr.on('data', (chunk) => { log = (log + chunk).slice(-4000) })
    for (const deadline = Date.now() + 90_000; ;) {
      if (child.exitCode !== null || Date.now() > deadline) throw Error('compose server did not start: ' + log)
      try { if ((await fetch('http://127.0.0.1:' + serverPort + '/api/pipeline/specs')).ok) break } catch { /* not up yet */ }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    front = createServer((req, res) => route(world, req, res, { apiPort, serverPort }))
    front.on('upgrade', (req, socket, head) => tunnel(req, socket, head, serverPort))
    await listen(front, frontPort)
    return Object.assign(world, { base: 'http://127.0.0.1:' + frontPort, ports: [apiPort, serverPort, agentPort, frontPort], project: p })
  } catch (error) {
    await world.stop()
    throw error
  }
}

/** The page's live updates come from the server itself. */
function tunnel(req, socket, head, port) {
  const upstream = forward({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: req.headers })
  upstream.on('upgrade', (answer, peer, first) => {
    const lines = Object.entries(answer.headers).map(([name, value]) => name + ': ' + value)
    socket.write(['HTTP/1.1 101 Switching Protocols', ...lines, '', ''].join('\r\n'))
    socket.write(first)
    peer.write(head)
    peer.on('error', () => socket.destroy())
    socket.on('error', () => peer.destroy())
    socket.on('close', () => peer.destroy())
    peer.pipe(socket).pipe(peer)
  })
  upstream.on('response', () => socket.destroy())
  upstream.on('error', () => socket.destroy())
  upstream.end()
}

function route(world, req, res, { apiPort, serverPort }) {
  const isolated = ISOLATED.test(req.url)
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    const path = req.url.split('?')[0]
    if (req.method !== 'GET') world.sent.push({ method: req.method, path, body: body.length ? JSON.parse(body) : undefined })
    const headers = { ...req.headers, ...(isolated && { 'x-test-caller': 'worker' }) }
    const upstream = forward({ host: '127.0.0.1', port: isolated ? apiPort : serverPort, path: req.url, method: req.method, headers }, (answer) => {
      res.writeHead(answer.statusCode, answer.headers)
      answer.pipe(res)
    })
    upstream.on('error', () => res.destroy())
    upstream.end(body)
  })
}
