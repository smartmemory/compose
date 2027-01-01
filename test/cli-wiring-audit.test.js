import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { parse } from 'yaml'
import { attachVisionRoutes } from '../server/vision-routes.js'
import { VisionStore } from '../server/vision-store.js'

const repo = fileURLToPath(new URL('../', import.meta.url))
const cli = join(repo, 'bin/compose.js')

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'compose-cli-wiring-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  return cwd
}

function write(root, relative, value) {
  const file = join(root, relative)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
}

function env(cwd, overrides = {}) {
  return { ...process.env, HOME: cwd, COMPOSE_TARGET: cwd, COMPOSE_PORT: '1',
    COMPOSE_NO_PLUGIN_INSTALL: '1', ...overrides }
}

function run(cwd, args, overrides) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd, env: env(cwd, overrides), encoding: 'utf8', timeout: 60_000,
  })
  assert.ifError(result.error)
  return result
}

test('pipeline add writes a validated v1 step and rewires its successor', t => {
  const cwd = fixture(t)
  const pipeline = 'pipelines/build.stratum.yaml'
  mkdirSync(join(cwd, 'pipelines'))
  copyFileSync(join(repo, pipeline), join(cwd, pipeline))
  const { status, stdout, stderr } = run(cwd, [
    'pipeline', 'add', '--id', 'check-design', '--after', 'explore_design',
    '--intent', 'Check design for ${input.featureCode}. Return PhaseResult.',
  ])
  assert.equal(status, 0, stderr)
  assert.match(stdout, /Added step "check-design"/)
  const [added, successor] = parse(readFileSync(join(cwd, pipeline), 'utf8')).flows.build.steps.slice(1, 3)
  assert.deepEqual(added, {
    id: 'check-design', agent: 'claude',
    do: 'Check design for ${input.featureCode}. Return PhaseResult.',
    out: 'PhaseResult', attempts: 2, after: ['explore_design'],
  })
  assert.deepEqual(successor.after, ['check-design'])
})

for (const [verb, pipeline] of [['build', 'build'], ['fix', 'bug-fix'], ['plan', 'plan']]) {
  for (const selector of [['--workspace=n4-target'], ['--workspace', 'n4-target']]) {
    test(`${verb} --abort reads the selected workspace (${selector.join(' ')})`, t => {
      const root = fixture(t)
      const target = join(root, 'selected-project')
      write(root, '.compose/compose.json', { workspaceId: 'n4-caller' })
      write(target, '.compose/compose.json', { workspaceId: 'n4-target' })
      write(target, `pipelines/${pipeline}.stratum.yaml`, '')
      write(target, '.compose/data/active-build.json', { featureCode: 'N4-TARGET-1', status: 'running' })
      const command = verb === 'build' ? ['build'] : ['build', '--preset', verb]
      const requested = verb === 'plan' ? ['--code', 'N4-OTHER-1'] : ['N4-OTHER-1']
      const { status, stdout, stderr } = run(root, [...command, ...selector, ...requested, '--abort'])
      assert.equal(status, 1)
      assert.match(stdout + stderr, /Active build is for N4-TARGET-1, not N4-OTHER-1/,
        (stdout + stderr).trim())
    })
  }
}

test('an exact build dry run is rejected before dispatch', t => {
  const cwd = fixture(t)
  write(cwd, '.compose/compose.json', {})
  write(cwd, 'pipelines/build.stratum.yaml', 'version: 0')
  write(cwd, 'docs/features/N4-TEST/feature.json', { code: 'N4-TEST' })
  const { status, stdout, stderr } = run(cwd, ['build', 'N4-TEST', '--dry-run', '--skip-triage'])
  assert.equal(status, 1)
  assert.match(stderr, /--dry-run.*batch/, (stdout + stderr).trim())
  assert.equal(existsSync(join(cwd, '.compose/data')), false)
})

test('batch dry run previews an uninitialized workspace without seeding it', t => {
  const cwd = fixture(t)
  write(cwd, 'ROADMAP.md', '# Roadmap\n\n## Phase A\n\n| # | Feature | Item | Status |\n|---|---|---|---|\n| 1 | N4-TEST-1 | Example | PLANNED |\n')
  const { status, stdout, stderr } = run(cwd, ['build', '--all', '--dry-run', '--no-stratum'])
  assert.equal(status, 0, stderr)
  assert.match(stdout, /Build order \(1 feature\)[\s\S]*N4-TEST-1/, stdout)
  assert.equal(existsSync(join(cwd, '.compose')), false, stdout)
  assert.equal(existsSync(join(cwd, 'pipelines')), false)
})

test('qa-scope reports affected routes without claiming an adjacent-route count', t => {
  const cwd = fixture(t)
  write(cwd, '.compose/compose.json', {})
  write(cwd, 'docs/features/N4-QA-1/feature.json', { code: 'N4-QA-1', filesChanged: ['pages/account/profile.tsx'] })
  write(cwd, 'pages/account/settings.tsx', '')
  const { status, stdout, stderr } = run(cwd, ['qa-scope', 'N4-QA-1'])
  assert.equal(status, 1, stdout + stderr)
  assert.match(stdout, /Affected routes \(1\):\s+\/account\/profile/)
  assert.match(stderr, /Adjacent routes unavailable: no route inventory/, stderr)
  assert.doesNotMatch(stdout, /Adjacent routes \(0\)/)
})

test('qa-scope checks the project route list and distinguishes adjacent from unrelated pages', t => {
  const cwd = fixture(t)
  write(cwd, '.compose/compose.json', {})
  write(cwd, 'docs/features/N4-QA-1/feature.json', { code: 'N4-QA-1', filesChanged: ['pages/account/profile.tsx'] })
  write(cwd, '.compose/routes.yaml', [
    'mappings:',
    '  - pattern: "pages/account/profile.tsx"',
    '    routes: ["/account/profile"]',
    '  - pattern: "pages/account/index.tsx"',
    '    routes: ["/account", "/account/billing", "/help"]',
  ].join('\n'))
  const { status, stdout, stderr } = run(cwd, ['qa-scope', 'N4-QA-1'])
  assert.equal(status, 0, stdout + stderr)
  assert.match(stdout, /Affected routes \(1\):\s+\/account\/profile/)
  assert.match(stdout, /Adjacent routes \(2\):\s+\/account\s+\/account\/billing/)
  assert.doesNotMatch(stdout, /\/help/)
  assert.doesNotMatch(stderr, /Adjacent routes unavailable/)
})

test('gate resolve reports a conflict with the already stored outcome', async t => {
  const cwd = fixture(t)
  const data = join(cwd, '.compose/data')
  write(cwd, '.compose/data/vision-state.json', {
    items: [], connections: [], gates: [{ id: 'n4-gate', status: 'resolved', outcome: 'approve' }],
  })
  const store = new VisionStore(data)
  const previousToken = process.env.COMPOSE_API_TOKEN
  process.env.COMPOSE_API_TOKEN = 'n4-test-token'
  t.after(() => {
    if (previousToken === undefined) delete process.env.COMPOSE_API_TOKEN
    else process.env.COMPOSE_API_TOKEN = previousToken
  })
  const app = express()
  app.use(express.json())
  attachVisionRoutes(app, { store, projectRoot: cwd, scheduleBroadcast() {}, broadcastMessage() {} })
  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  t.after(() => server.close())
  const result = await new Promise(resolve => {
    execFile(process.execPath, [cli, 'gates', 'resolve', 'n4-gate', '--kill'], {
      cwd, timeout: 60_000, env: env(cwd, { COMPOSE_URL: `http://127.0.0.1:${server.address().port}` }),
    }, (error, stdout, stderr) => resolve({ status: error?.code ?? 0, stdout, stderr }))
  })
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stderr, /already resolved.*approve.*requested kill/)
  assert.equal(result.stdout, '')
  assert.equal(store.gates.get('n4-gate').outcome, 'approve')
})

for (const [preset, pipeline] of [['fix', 'bug-fix'], ['plan', 'plan']]) {
  test(`build --preset ${preset} rejects a dry run before entering its runner`, t => {
    const cwd = fixture(t)
    write(cwd, '.compose/compose.json', {})
    write(cwd, `pipelines/${pipeline}.stratum.yaml`, '')
    const { status, stdout, stderr } = run(cwd, ['build', '--preset', preset, '--dry-run', '--abort'])
    assert.equal(status, 1)
    assert.match(stderr, /--dry-run.*batch/, stdout + stderr)
  })
}

test('historical QA evidence supplies paths without adding a statusless roadmap feature', async t => {
  const { readFeatureChanges, readFeature } = await import('../lib/feature-json.js')
  const cwd = fixture(t)
  const file = 'docs/features/N4-QA-1/feature.json'
  const paths = ['pages/account/profile.tsx']
  const read = () => readFeatureChanges(cwd, 'N4-QA-1', 'docs/features', () => {})
  write(cwd, file, { code: 'N4-QA-1', filesChanged: paths })
  assert.deepEqual(read(), paths)
  assert.equal(readFeature(cwd, 'N4-QA-1', 'docs/features', () => {}), null)
  write(cwd, file, { code: 'OTHER-1', filesChanged: paths })
  assert.equal(read(), null)
  write(cwd, file, { code: 'N4-QA-1', filesChanged: [7] })
  assert.equal(read(), null)
})
