// Private on-disk launcher protocol with an independently computed Python input digest.
// No shared scripts, credentials, service ports or queue files.

// === 1. IMPORTS ===
import { execFile, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { unitEntry } from '../../lib/launch-scope.js'
import { executorInputsDigest } from '../../lib/launch-executor.js'
import { digest, fingerprint } from '../../lib/work-contracts.js'

// === 2. WORKSPACE ===
/** Every test owns a disposable executor with a non-ASCII canonical working directory. */
export function workspace(t, wave = false) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'test_launch_executor_')))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const root = join(temp, 'café 🚤')
  const { cfg } = host(root)
  for (const dir of [cfg.scriptsDir, cfg.unitsDir, cfg.queuesDir]) mkdirSync(dir, { recursive: true })
  for (const name of ['detach_job.py', 'wave_plan.py'])
    copyFileSync(new URL('../fixtures/launch-executor.py', import.meta.url), join(cfg.scriptsDir, name))
  const input = prepare(root, wave)
  const { request, subject } = input.binding
  const lines = name => existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8').trim().split('\n') : []
  const launches = () => lines('calls').filter(cmd => ['run', 'launch'].includes(cmd))
  return { root, input, request, subject, query: { request, subject }, host: mode => host(root, mode), launches,
    starts: () => lines('starts'), calls: () => lines('calls'), read: suffix => read(root, request + '.' + suffix),
    save: (suffix, value) => writeFileSync(join(root, request + '.' + suffix), JSON.stringify(value)) }
}

/** Use real entry construction and complete, independent local proof and reservation identifiers. */
export function prepare(root, wave = false, retryOf = undefined, unit = 'unit-guide', kind = 'author') {
  const { cfg } = host(root)
  const binding = JSON.parse(readFileSync(new URL('../../docs/features/COMP-V21-REPLAN/example.json', import.meta.url))).at(-1)
  const request = randomUUID(), now = Date.now()
  const brief = '# Guide\nmodel: local\nwork-kind: ' + kind + '\n' + (wave ? 'wave: group\neffort: medium\n' : '')
  mkdirSync(join(cfg.unitsDir, unit), { recursive: true })
  writeFileSync(join(cfg.unitsDir, unit, 'brief.md'), brief)
  const entry = unitEntry({ id: unit, lane: binding.lane, brief, row: { state: 'ready' },
    wave: wave ? { step: 'prepare', state: { choosable: true } } : null })
  if (wave) {
    binding.wave = { wave: 'group', step: 'prepare', run: 'real-test-run', approval: digest('wave-approval') }
    Object.defineProperty(entry, 'approvalWave', { value: binding.wave.approval })
  }
  Object.assign(binding, { request, unit, allowEvent: randomUUID(), ...(retryOf && { retryOf }) })
  binding.attempt.attempt = randomUUID()
  binding.executorInputs.sha256 = executorInputsDigest(entry, cfg)
  binding.brief.sha256 = digest(brief)
  Object.assign(binding.admission, { reservation: randomUUID(), evaluatedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 90000).toISOString() })
  const summary = { request, workspace: binding.subject.workspace, feature: 'shop:DOCS-1', unit, lane: entry.lane,
    label: entry.label, model: entry.model, wave: wave ? 'group / prepare' : null, briefSha256: binding.brief.sha256,
    expires: now + 90000, digest: fingerprint(entry), ...(retryOf && { retryOf }) }
  return { summary, entry, binding }
}

// === 3. HOST ===
/** The configured executable receives only fixture environment and a bounded lifetime. */
export function host(root, mode = 'normal') {
  const cfg = { python: 'python3', scriptsDir: join(root, 'scripts'), cwd: root,
    queuesDir: join(root, 'queues'), unitsDir: join(root, 'units') }
  return { cfg, machine: 'test-runner', account: userInfo().username,
    canRead: ({ root: path, subject }) => root === path && subject.workspace === 'test-suite',
    authorize: () => !existsSync(join(root, 'stop')) && !existsSync(join(root, 'changed')),
    evidence: ({ binding }) => read(root, binding.request + '.proof'),
    execute: ([python, ...args]) => new Promise(resolve => execFile(python, args,
      { cwd: root, timeout: 15000, env: { PATH: process.env.PATH, HOME: root, TEST_EXECUTOR_MODE: mode } },
      (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr, signal: error?.signal }))),
  }
}

/** Interrupt a separate Compose process immediately after publishing the claim or before linking the worker. */
export function crash(w, when) {
  const source = `
    import { host } from './test/helpers/launch-executor.js'
    import { startBound } from './lib/launch-executor.js'
    const [root, when, data] = process.argv.slice(1)
    const adapter = host(root)
    const execute = adapter.execute
    if (when === 'claimed') adapter.execute = argv => {
      if (argv[2] === 'run') process.kill(process.pid, 'SIGKILL')
      return execute(argv)
    }
    if (when === 'marked') adapter.evidence = () => process.kill(process.pid, 'SIGKILL')
    await startBound(root, JSON.parse(data), adapter)
  `
  return spawnSync(process.execPath, ['--input-type=module', '-e', source, w.root, when, JSON.stringify(w.input)],
    { cwd: new URL('../../', import.meta.url), timeout: 20000, encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: w.root, TMPDIR: w.root } })
}

const read = (root, name) => JSON.parse(readFileSync(join(root, name)))
