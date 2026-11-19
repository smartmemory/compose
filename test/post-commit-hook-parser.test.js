import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

function runHook(t, trailers, { refuse = false } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'compose-post-commit-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = {
    ...process.env, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    COMPOSE_HOOK_LOG: join(cwd, 'hook.log'),
  }
  const run = (cmd, args) => spawnSync(cmd, args, { cwd, env, encoding: 'utf8' })
  for (const args of [
    ['-c', 'init.templateDir=', 'init', '-q'],
    ['-c', 'core.hooksPath=/dev/null', 'commit', '--allow-empty', '-qm',
      `Fixture completion\n\n${trailers.map(value => 'Records-completion: ' + value).join('\n')}`],
  ]) {
    const result = run('git', args)
    assert.equal(result.status, 0, result.stderr)
  }

  const recorder = join(cwd, 'recorder.cjs')
  writeFileSync(recorder, `
    const args = process.argv.slice(2);
    require('node:fs').appendFileSync('calls.jsonl', JSON.stringify(args) + '\\n');
    if (${refuse} && args[1] === 'CODE-1' && !args.some(arg => arg.startsWith('--tests-pass='))) {
      console.error('missing --tests-pass evidence');
      process.exitCode = 1;
    }
  `)
  const hook = join(cwd, 'post-commit')
  writeFileSync(hook, readFileSync(new URL('../bin/git-hooks/post-commit.template', import.meta.url), 'utf8')
    .replace('__COMPOSE_NODE__', process.execPath)
    .replace('__COMPOSE_BIN__', recorder)
    .replace('__COMPOSE_WORKSPACE_ID__', 'fixture'))
  const result = run('bash', [hook])
  assert.ifError(result.error)
  const calls = readFileSync(join(cwd, 'calls.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  return { ...result, calls, log: readFileSync(env.COMPOSE_HOOK_LOG, 'utf8') }
}

test('the post-commit hook does not attest a bare completion trailer', t => {
  const result = runHook(t, ['CODE-1'])
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.calls[0].find(arg => arg.startsWith('--tests-pass=')), undefined)
})

test('qualifier-like notes never turn into an attestation', t => {
  const result = runHook(t, ['CODE-1 notes="follow-up: tests_pass=false"'])
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.calls[0].find(arg => arg.startsWith('--tests-pass=')), undefined)
  assert.ok(result.calls[0].includes('--notes=follow-up: tests_pass=false'))
})

test('explicit true and false are forwarded and unknown qualifiers still warn', t => {
  const result = runHook(t, ['CODE-1 tests_pass=true', 'CODE-2 other=value tests_pass=false'])
  assert.equal(result.status, 0, result.stderr)
  assert.ok(result.calls[0].includes('--tests-pass=true'))
  assert.ok(result.calls[1].includes('--tests-pass=false'))
  assert.match(result.stderr, /unknown qualifier "other=value"/)
  assert.match(result.log, /unknown qualifier "other=value"/)
})

test('a refused completion is visible and the next trailer still runs', t => {
  const result = runHook(t, ['CODE-1', 'CODE-2 tests_pass=true'], { refuse: true })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /record_completion failed for CODE-1/)
  assert.match(result.log, /missing --tests-pass evidence/)
  assert.equal(result.calls.length, 2)
})
