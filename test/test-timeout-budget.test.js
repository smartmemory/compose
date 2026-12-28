/**
 * Why `--test-timeout` is 900000 and not 300000.
 *
 * Up to Node 23 `--test-timeout` applies to EVERY test, including the implicit
 * file-level test node wraps around a test file. So it is not a per-test guard: it
 * caps a file's TOTAL wall time. Compose's two slowest files (ts-cutover-consumer-fanout-golden,
 * lifecycle-backfill) run 40-80s idle but 120-300s on a loaded machine, so at 300s
 * they were killed while perfectly healthy — measured 5/42 under load on
 * 2026-09-07, 0/67 isolated.
 *
 * The kill is near-silent, which is why it went unexplained twice: a file-level
 * timeout emits ONLY a file-level `not ok` with `# fail 0` and no subtest message,
 * so a log tail shows a failing file and no failing test. Both earlier sightings
 * left exactly that trace and were nearly written off as flakes.
 *
 * The first test below pins the SEMANTICS (with a real subprocess, so node itself
 * produces the evidence) and the second pins the CONSEQUENCE for our config.
 *
 * Node 24.0.0 made the file-level test exempt (FileTest sets `this.timeout = null` in
 * lib/internal/test_runner/runner.js; 23.11.0 and 22.22.3 do not). There the limit is
 * per test, and NOTHING of node's ends a file that hangs outside a test: a leaked
 * timer or a top-level await runs on until somebody stops it. The ceiling stays,
 * because Node 22 is supported and is what CI and the push hook run.
 *
 * 2026-10-12 recurrence: build-model-route-outcomes grew to 14 real wave builds and
 * 750-850s loaded, so the 900s cap killed it mid-build and it read as a hang. Raising
 * the cap again only moves the cliff. Instead the third test pins a per-file cap on
 * wave builds (WAVE_BUILDS_PER_FILE in test/helpers/routing-runtime-fixture.js).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILE_IS_CAPPED = Number(process.versions.node.split('.')[0]) < 24;

test(FILE_IS_CAPPED ? '--test-timeout caps a FILE\'s total wall time, not each test (the whole reason for 900s)'
  : '--test-timeout caps each test and not the file (Node 24 and later)', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tt-budget-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'fixture.test.js');
  // Four 300ms tests: no single test exceeds 500ms, the file's total does.
  writeFileSync(file, [
    "import { test } from 'node:test';",
    'const sleep = (ms) => new Promise((r) => setTimeout(r, ms));',
    'for (const i of [1, 2, 3, 4]) test(`sub ${i}`, async () => { await sleep(300); });',
  ].join('\n'));

  // NODE_TEST_CONTEXT is inherited from our own runner; leaving it set makes the
  // child refuse to run files ("run() is being called recursively").
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-timeout=500', file], { encoding: 'utf8', env });
  const out = `${r.stdout}${r.stderr}`;

  if (!FILE_IS_CAPPED) {
    assert.equal(r.status, 0, out);
    assert.match(out, /^# pass 4$/m, 'the file ran longer than the limit and no test did');
    // The limit is still there, for one test.
    writeFileSync(file, "import { test } from 'node:test';\ntest('slow', async () => { await new Promise((r) => setTimeout(r, 1500)); });\n");
    const one = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-timeout=500', file], { encoding: 'utf8', env });
    assert.notEqual(one.status, 0, one.stdout);
    assert.match(one.stdout, /not ok 1 - slow/);
    assert.match(one.stdout, /failureType: 'testTimeoutFailure'/);
    return;
  }
  assert.match(out, /failureType: 'testTimeoutFailure'/, `expected a timeout kill:\n${out}`);
  assert.match(out, /not ok 1 - .*fixture\.test\.js/, 'the FILE is what fails, not a test');
  assert.match(out, /^# fail 0$/m,
    'and it reports ZERO failing tests — which is why this kill reads as an unexplained flake');
});

test('every --test-timeout in package.json clears the slowest file\'s loaded wall time', () => {
  const pkg = JSON.parse(spawnSync(process.execPath,
    ['-e', `process.stdout.write(require('fs').readFileSync(${JSON.stringify(join(REPO_ROOT, 'package.json'))}, 'utf8'))`],
    { encoding: 'utf8' }).stdout);
  const found = Object.entries(pkg.scripts)
    .flatMap(([name, cmd]) => [...String(cmd).matchAll(/--test-timeout=(\d+)/g)].map((m) => [name, Number(m[1])]));

  assert.ok(found.length >= 3, `expected the node-test scripts to set a timeout, found ${found.length}`);
  // 301s was the measured clip point; 900s leaves ~3x headroom over the worst
  // loaded run. Lower it only with a measurement that says the files got faster.
  for (const [name, ms] of found) {
    assert.ok(ms >= 900_000,
      `scripts.${name} sets --test-timeout=${ms}; under load the slowest file has taken 301s, so this kills healthy files`);
  }
});

test('a test file over WAVE_BUILDS_PER_FILE fails at the extra build, not at the file timeout', async () => {
  const { admitWaveBuild, WAVE_BUILDS_PER_FILE } = await import('./helpers/routing-runtime-fixture.js');
  const file = `budget-probe-${process.pid}.test.js`;
  for (let i = 0; i < WAVE_BUILDS_PER_FILE; i++) admitWaveBuild(file);
  assert.throws(() => admitWaveBuild(file), /WAVE_BUILDS_PER_FILE=\d+; split the file/);
  admitWaveBuild(`${file}.other`); // the count is per file
});

for (const guarded of [true, false]) {
  test(`a test that times out while connecting ${guarded ? 'closes the late client (connectForTest)' : 'leaks it and holds the file open (control)'}`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'tt-connect-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'fixture.test.js');
    const helper = JSON.stringify(join(REPO_ROOT, 'test/helpers/connect-for-test.js'));
    // connect() finishes after the 200ms test timeout and owns a child that lives 8s on its own.
    writeFileSync(file, [
      "import { test } from 'node:test';",
      "import { spawn } from 'node:child_process';",
      `import { connectForTest } from ${helper};`,
      'const client = {',
      "  async connect() { await new Promise((r) => setTimeout(r, 600)); this.child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)']); },",
      '  async close() { this.child?.kill(); },',
      '};',
      "test('connects too late', { timeout: 200 }, async (t) => {",
      '  t.after(() => client.close());',
      `  await ${guarded ? 'connectForTest(t, client)' : 'client.connect()'};`,
      '});',
    ].join('\n'));
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const started = Date.now();
    const r = spawnSync(process.execPath, ['--test', '--test-timeout=4000', file], { encoding: 'utf8', env });
    const out = `${r.stdout}${r.stderr}`;
    assert.match(out, /test timed out after 200ms/, out);
    if (guarded) {
      assert.doesNotMatch(out, /test timed out after 4000ms/, 'the file must exit once the late client is closed');
      assert.ok(Date.now() - started < 4000, out);
    } else if (FILE_IS_CAPPED) {
      assert.match(out, /test timed out after 4000ms/, 'without the guard the leaked child holds the FILE until its cap');
    } else {
      // No cap on the file: it ends only because the leaked child gives up after 8s by itself.
      assert.doesNotMatch(out, /test timed out after 4000ms/, out);
      assert.ok(Date.now() - started >= 8000, 'without the guard the leaked child holds the FILE for as long as it lives');
    }
  });
}
