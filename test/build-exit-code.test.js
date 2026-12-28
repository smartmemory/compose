/**
 * COMP-COST-OWNER 0d-1 / 0d-2 — the terminal result is load-bearing.
 *
 * `runBuild` reaches its terminal failure state WITHOUT throwing: it writes the failed
 * history row, prints "Build failed", and falls through its cleanup blocks. Before the
 * explicit terminal result it resolved `undefined` there, so every caller read a failed
 * build as a success — `compose build` exited 0 and `runBuildAll` counted it as built.
 *
 * These drive the REAL CLI and the REAL runBuildAll with a loader capture at the
 * `lib/build.js` boundary, so no engine, no agent and no paid dispatch is started. The
 * stub's resolved value is the ONLY thing that varies between the pass and fail cases.
 *
 * Note the shape of the earlier failed attempt this guards against: dropping the
 * `abort &&` guard in bin/compose.js was INERT on its own, because nothing ever
 * resolved `{ok:false}` to gate on. A test that only exercises the CLI branch would
 * have passed while the defect stood. Each case here runs end to end from the CLI
 * argv to the process exit code.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const BIN_URL = new URL('../bin/compose.js', import.meta.url);
const BUILD_ALL_URL = new URL('../lib/build-all.js', import.meta.url);

/**
 * A loader that replaces `lib/build.js` with a stub whose `runBuild` resolves
 * `resultJson` verbatim. Intercepts BOTH import sites: bin/compose.js (`../lib/build.js`)
 * and lib/build-all.js (`./build.js`).
 */
function writeLoader(dir, resultJson, capturePath) {
  const loader = join(dir, 'capture-loader.mjs');
  const stub = `
    import { appendFileSync, writeFileSync } from 'node:fs';
    const RESULTS = ${JSON.stringify(resultJson)};
    export async function runBuild(featureCode, options) {
      appendFileSync(${JSON.stringify(capturePath)}, JSON.stringify({ featureCode }) + '\\n');
      const hit = RESULTS[featureCode] ?? RESULTS['*'];
      if (hit?.throwReason) throw new Error(hit.throwReason);
      if (hit?.earlierAgentsLeft) {
        const { EarlierAgentsLeft } = await import(${JSON.stringify(new URL('../lib/unfinished-runs.js', import.meta.url).href)});
        throw new EarlierAgentsLeft(hit.earlierAgentsLeft);
      }
      // Something else changes a feature while this one is being built.
      for (const { path, text } of hit?.writes ?? []) writeFileSync(path, text);
      return hit === 'undefined' ? undefined : hit;
    }
    export function deleteActiveBuild() { console.log('RECORD DELETED'); }
  `;
  writeFileSync(loader, `
    const STUB = 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(stub)});
    export async function resolve(specifier, context, nextResolve) {
      const fromBin = specifier === '../lib/build.js' && context.parentURL === ${JSON.stringify(BIN_URL.href)};
      const fromBuildAll = specifier === './build.js' && context.parentURL === ${JSON.stringify(BUILD_ALL_URL.href)};
      if (fromBin || fromBuildAll) return { url: STUB, shortCircuit: true };
      return nextResolve(specifier, context);
    }
  `);
  return loader;
}

function project(t, prefix) {
  const cwd = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, '.compose'), { recursive: true });
  mkdirSync(join(cwd, 'pipelines'));
  writeFileSync(join(cwd, '.compose/compose.json'), '{"version":2}');
  for (const spec of ['build', 'bug-fix', 'plan']) {
    writeFileSync(join(cwd, `pipelines/${spec}.stratum.yaml`), 'version: 1');
  }
  return cwd;
}

/** Run the real CLI with the stub wired in. Returns { status, stdout, stderr, calls }. */
function runCli(t, { cwd, argv, results }) {
  const capture = join(cwd, 'calls.jsonl');
  const loader = writeLoader(cwd, results, capture);
  const result = spawnSync(process.execPath,
    ['--experimental-loader', loader, fileURLToPath(BIN_URL), ...argv],
    { cwd, encoding: 'utf8', timeout: 60000, env: { ...process.env, NODE_ENV: 'test' } });
  const calls = existsSync(capture)
    ? readFileSync(capture, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
    : [];
  return { ...result, calls };
}

const FAILED = { ok: false, status: 'failed', featureCode: 'X', flowId: 'f1', failureReason: 'contract violated' };
const COMPLETE = { ok: true, status: 'complete', featureCode: 'X', flowId: 'f1', failureReason: null };

describe('COMP-COST-OWNER 0d-1 — a failed build exits non-zero', () => {
  function featureProject(t) {
    const cwd = project(t, 'exit-build-');
    mkdirSync(join(cwd, 'docs/features/X'), { recursive: true });
    writeFileSync(join(cwd, 'docs/features/X/feature.json'), '{"code":"X","status":"PLANNED"}');
    return cwd;
  }

  for (const [command, args] of [['build', ['X', '--skip-triage']], ['fix', ['BUG-1']], ['plan', ['a short explanation']]]) {
    test('the terminal masks a thrown error from ' + command, t => {
      const cwd = featureProject(t);
      mkdirSync(join(cwd, 'docs/bugs/BUG-1'), { recursive: true });
      writeFileSync(join(cwd, 'docs/bugs/BUG-1/description.md'), '# BUG-1: it breaks\n');
      const r = runCli(t, { cwd, argv: [command, ...args], results: { '*': { throwReason: 'Fixture failed --password=made-up-value' } } });
      assert.equal(r.calls.length, 1);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /Fixture failed/);
      assert.doesNotMatch(r.stdout + r.stderr, /made-up-value/);
    });
  }

  test('compose build exits 1 when the build resolves ok:false', t => {
    const cwd = featureProject(t);
    const r = runCli(t, { cwd, argv: ['build', 'X', '--skip-triage'], results: { '*': FAILED } });
    assert.equal(r.calls.length, 1, `runBuild must be reached: ${r.stdout}${r.stderr}`);
    assert.equal(r.status, 1, `a failed build must exit 1: ${r.stdout}${r.stderr}`);
  });

  test('compose build still exits 0 when the build resolves ok:true', t => {
    const cwd = featureProject(t);
    const r = runCli(t, { cwd, argv: ['build', 'X', '--skip-triage'], results: { '*': COMPLETE } });
    assert.equal(r.calls.length, 1, `runBuild must be reached: ${r.stdout}${r.stderr}`);
    assert.equal(r.status, 0, `a clean build must exit 0: ${r.stdout}${r.stderr}`);
  });

  test('compose fix exits 1 when the run resolves ok:false', t => {
    const cwd = project(t, 'exit-fix-');
    mkdirSync(join(cwd, 'docs/bugs/BUG-1'), { recursive: true });
    writeFileSync(join(cwd, 'docs/bugs/BUG-1/description.md'), '# BUG-1: it breaks\n');
    const r = runCli(t, { cwd, argv: ['fix', 'BUG-1'], results: { '*': FAILED } });
    assert.equal(r.calls.length, 1, `runBuild must be reached: ${r.stdout}${r.stderr}`);
    assert.equal(r.status, 1, `a failed fix must exit 1: ${r.stdout}${r.stderr}`);
  });

  test('compose plan exits 1 when the run resolves ok:false', t => {
    const cwd = project(t, 'exit-plan-');
    const r = runCli(t, { cwd, argv: ['plan', 'a thing worth planning'], results: { '*': FAILED } });
    assert.equal(r.calls.length, 1, `runBuild must be reached: ${r.stdout}${r.stderr}`);
    assert.equal(r.status, 1, `a failed plan must exit 1: ${r.stdout}${r.stderr}`);
  });
});

describe('COMP-COST-OWNER 0d-2 — batch builds do not count a failure as built', () => {
  /**
   * Drives the REAL runBuildAll in a child process with the same stub. runBuildAll
   * takes `roadmapPath`, so no repo ROADMAP.md is touched.
   */
  function runAll(t, results, roadmap) {
    const cwd = project(t, 'exit-all-');
    const roadmapPath = join(cwd, 'ROADMAP.md');
    writeFileSync(roadmapPath, roadmap);
    const loader = writeLoader(cwd, results, join(cwd, 'calls.jsonl'));
    const driver = join(cwd, 'driver.mjs');
    writeFileSync(driver, `
      const { runBuildAll } = await import(${JSON.stringify(new URL('../lib/build-all.js', import.meta.url).href)});
      const out = await runBuildAll({ cwd: ${JSON.stringify(cwd)}, roadmapPath: ${JSON.stringify(roadmapPath)} });
      console.log('RESULT_JSON:' + JSON.stringify(out));
    `);
    const r = spawnSync(process.execPath, ['--experimental-loader', loader, driver],
      { cwd, encoding: 'utf8', timeout: 60000, env: { ...process.env, NODE_ENV: 'test' } });
    const line = (r.stdout || '').split('\n').find(l => l.startsWith('RESULT_JSON:'));
    assert.ok(line, `driver must report a result: ${r.stdout}${r.stderr}`);
    return JSON.parse(line.slice('RESULT_JSON:'.length));
  }

  const ROADMAP = [
    '# Roadmap',
    '',
    '| Feature | Description | Status | Depends On |',
    '|---|---|---|---|',
    '| A-1 | first | PLANNED | |',
    '| A-2 | second | PLANNED | |',
    '',
  ].join('\n');

  // Same-phase roadmap entries are implicitly chained by buildDag, so A-2 depends on
  // A-1. That makes this case cover BOTH halves of the defect: the failure is counted
  // as failed rather than built, and — because it now lands in `failed` — it blocks its
  // dependent. Previously A-1 was reported as built and A-2 ran on top of it.
  test('a finished workflow held for review does not count as built or unlock a dependent', t => {
    const out = runAll(t, { 'A-1': { ...COMPLETE, completionHeld: true }, 'A-2': COMPLETE }, ROADMAP);
    assert.deepEqual(out.failed, []);
    assert.deepEqual(out.built, []);
    assert.deepEqual(out.skipped, ['A-1', 'A-2']);
    assert.match(out.skippedReasons['A-1'], /review/);
    assert.match(out.skippedReasons['A-2'], /A-1/);
  });

  test('a build resolving ok:false is counted failed and blocks its dependent', t => {
    const out = runAll(t, { 'A-1': FAILED, 'A-2': COMPLETE }, ROADMAP);
    assert.deepEqual(out.failed, ['A-1'], 'the ok:false build must be counted as failed');
    assert.deepEqual(out.built, [], 'a failed build must not be counted as built');
    assert.deepEqual(out.skipped, ['A-2'], 'the dependent must be skipped, not built on a failure');
  });

  test('a build resolving ok:true is still counted as built', t => {
    const out = runAll(t, { '*': COMPLETE }, ROADMAP);
    assert.deepEqual(out.built, ['A-1', 'A-2']);
    assert.deepEqual(out.failed, []);
  });
});

describe('Build all starts nothing whose prerequisites are not finished', () => {
  const recordPath = (cwd, code) => join(cwd, 'docs/features', code, 'feature.json');
  const state = (cwd, code, status) => ({ path: recordPath(cwd, code), text: JSON.stringify({ code, status }) });
  function sections(t, items) {
    const cwd = project(t, 'sweep-needs-');
    writeFileSync(join(cwd, 'ROADMAP.md'), '# Roadmap\n\n' + items.map(([code, status]) => `### ${code} — Item\n**Status:** ${status}\n`).join('\n'));
    for (const [code, status, depends_on = []] of items) {
      mkdirSync(join(cwd, 'docs/features', code), { recursive: true });
      writeFileSync(recordPath(cwd, code), JSON.stringify({ code, status, depends_on }));
    }
    return cwd;
  }

  test('a failed prerequisite in the heading blocks the start even when the record links to a finished item', t => {
    const cwd = sections(t, [['PRE-1', 'PLANNED'], ['DONE-1', 'COMPLETE'], ['DEP-1', 'PLANNED'], ['FREE-1', 'PLANNED']]);
    const file = join(cwd, 'ROADMAP.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace('### DEP-1 — Item\n', '### DEP-1 — Item\n**Depends On:** PRE-1\n'));
    writeFileSync(recordPath(cwd, 'DEP-1'), JSON.stringify({ code: 'DEP-1', status: 'PLANNED', links: [{ kind: 'depends_on', to_code: 'DONE-1' }] }));
    const r = runCli(t, { cwd, argv: ['build', '--all'], results: { 'PRE-1': FAILED, '*': COMPLETE } });
    assert.deepEqual(r.calls.map(c => c.featureCode), ['PRE-1', 'FREE-1'], r.stdout + r.stderr);
    assert.match(r.stdout, /Skipping DEP-1 .*dependency PRE-1 failed/);
  });

  test('a blocked or unknown prerequisite holds the feature and what waits for it, and the rest is built', (t) => {
    const cwd = sections(t, [['PRE-1', 'BLOCKED'], ['DEP-1', 'PLANNED', ['PRE-1']], ['DEP-2', 'PLANNED', ['DEP-1']], ['DEP-3', 'PLANNED', ['OUT-1']], ['FREE-1', 'PLANNED']]);
    const r = runCli(t, { cwd, argv: ['build', '--all'], results: { '*': COMPLETE } });
    assert.deepEqual(r.calls.map((c) => c.featureCode), ['FREE-1'], r.stdout + r.stderr);
    assert.match(r.stdout, /DEP-1: waits for PRE-1 \(blocked\)/);
    assert.match(r.stdout, /DEP-1 \(a prerequisite is not finished\)/);
  });

  test('a feature held by the agents of an earlier run is not a failure, and its build record stays', (t) => {
    const cwd = sections(t, [['ONE-1', 'PLANNED'], ['DEP-1', 'PLANNED', ['ONE-1']]]);
    mkdirSync(join(cwd, '.compose/data'), { recursive: true });
    writeFileSync(join(cwd, '.compose/data/active-build.json'), JSON.stringify({ featureCode: 'ONE-1', flowId: 'old', status: 'running' }));
    const r = runCli(t, { cwd, argv: ['build', '--all'], results: { '*': { earlierAgentsLeft: 'Refusing to start: work may still be going' } } });
    assert.deepEqual(r.calls.map((c) => c.featureCode), ['ONE-1'], r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /RECORD DELETED|failed/);
    assert.match(r.stdout, /Held ONE-1: Refusing to start: work may still be going/);
    assert.match(r.stdout, /ONE-1 \(an earlier run may still be working\)/);
  });

  test('two features named by hand are a batch too', (t) => {
    const cwd = sections(t, [['PRE-1', 'PLANNED'], ['DEP-1', 'PLANNED', ['PRE-1']], ['FREE-1', 'PLANNED']]);
    const r = runCli(t, { cwd, argv: ['build', 'DEP-1', 'FREE-1'], results: { '*': COMPLETE } });
    assert.deepEqual(r.calls.map((c) => c.featureCode), ['FREE-1'], r.stdout + r.stderr);
  });

  test('one feature picked by hand is built, and the open prerequisite is named', t => {
    const cwd = sections(t, [['PRE-1', 'BLOCKED'], ['DEP-1', 'PLANNED', ['PRE-1']]]);
    const r = runCli(t, { cwd, argv: ['build', 'DEP-1', '--skip-triage'], results: { '*': COMPLETE } });
    assert.deepEqual(r.calls.map((c) => c.featureCode), ['DEP-1'], r.stdout + r.stderr);
    assert.match(r.stdout, /DEP-1 waits for PRE-1 \(blocked\)\. You picked it by hand/);
  });

  test('a prerequisite that was opened again during the sweep holds the next start', (t) => {
    const cwd = sections(t, [['PRE-1', 'COMPLETE'], ['FREE-1', 'PLANNED'], ['DEP-1', 'PLANNED', ['PRE-1']], ['DEP-2', 'PLANNED', ['FREE-1']]]);
    const writes = [state(cwd, 'PRE-1', 'IN_PROGRESS'), state(cwd, 'FREE-1', 'COMPLETE')];
    const r = runCli(t, { cwd, argv: ['build', '--all'], results: { '*': COMPLETE, 'FREE-1': { ...COMPLETE, writes } } });
    assert.deepEqual(r.calls.map((c) => c.featureCode), ['FREE-1', 'DEP-2'], r.stdout + r.stderr);
    assert.match(r.stdout, /Held DEP-1: waits for PRE-1 \(not done yet\)/);
  });

  test('a prerequisite the sweep built itself and somebody opened again holds the next start', (t) => {
    const cwd = sections(t, [['PRE-1', 'PLANNED'], ['FREE-1', 'PLANNED'], ['DEP-1', 'PLANNED', ['PRE-1']]]);
    const results = {
      '*': COMPLETE,
      'PRE-1': { ...COMPLETE, writes: [state(cwd, 'PRE-1', 'COMPLETE')] },
      'FREE-1': { ...COMPLETE, writes: [state(cwd, 'PRE-1', 'IN_PROGRESS')] },
    };
    const r = runCli(t, { cwd, argv: ['build', '--all'], results });
    assert.deepEqual(r.calls.map((c) => c.featureCode), ['PRE-1', 'FREE-1'], r.stdout + r.stderr);
    assert.match(r.stdout, /Held DEP-1: waits for PRE-1 \(not done yet\)/);
  });

  /** A table kept by hand: a build writes the record of the feature, never the row. */
  function handKept(t, records) {
    const cwd = sections(t, records);
    writeFileSync(join(cwd, 'ROADMAP.md'), ['# Roadmap', '', '## Phase 1', '', '| ID | Item | Status |', '|---|---|---|',
      ...['PRE-1', 'FREE-1', 'DEP-1'].map((code) => `| ${code} | item | PLANNED |`), ''].join('\n'));
    return cwd;
  }

  test('a table that no build writes: the record of the prerequisite decides, and moving its row holds too', (t) => {
    const items = [['PRE-1', 'PLANNED'], ['FREE-1', 'PLANNED'], ['DEP-1', 'PLANNED', ['PRE-1']]];
    const run = (free) => {
      const cwd = handKept(t, items);
      const results = { '*': COMPLETE, 'PRE-1': { ...COMPLETE, writes: [state(cwd, 'PRE-1', 'COMPLETE')] }, 'FREE-1': { ...COMPLETE, writes: free(cwd) } };
      return runCli(t, { cwd, argv: ['build', '--all'], results });
    };
    const built = (r) => r.calls.map((c) => c.featureCode);
    const kept = run(() => []);
    assert.deepEqual(built(kept), ['PRE-1', 'FREE-1', 'DEP-1'], kept.stdout + kept.stderr);
    const reopened = run((cwd) => [state(cwd, 'PRE-1', 'IN_PROGRESS')]);
    assert.deepEqual(built(reopened), ['PRE-1', 'FREE-1'], reopened.stdout + reopened.stderr);
    const moved = run((cwd) => [{ path: join(cwd, 'ROADMAP.md'), text: readFileSync(join(cwd, 'ROADMAP.md'), 'utf8').replace('| PRE-1 | item | PLANNED |', '| PRE-1 | item | BLOCKED |') }]);
    assert.deepEqual(built(moved), ['PRE-1', 'FREE-1'], moved.stdout + moved.stderr);
  });

  test('a failed root blocks its consumer but leaves the next independent row runnable', t => {
    const cwd = handKept(t, [['PRE-1', 'PLANNED'], ['FREE-1', 'PLANNED'], ['DEP-1', 'PLANNED', ['PRE-1']]]);
    const r = runCli(t, { cwd, argv: ['build', '--all'], results: { 'PRE-1': FAILED, '*': COMPLETE } });
    assert.deepEqual(r.calls.map(c => c.featureCode), ['PRE-1', 'FREE-1'], r.stdout + r.stderr);
    assert.match(r.stdout, /Skipping DEP-1 .*dependency PRE-1 failed/);
  });

  test('a cycle introduced mid-sweep holds its members without stopping independent work', t => {
    const cwd = sections(t, [['GO-1', 'PLANNED'], ['BAD-1', 'PLANNED'], ['NEXT-1', 'PLANNED'], ['FREE-1', 'PLANNED']]);
    const writes = [['BAD-1', 'NEXT-1'], ['NEXT-1', 'BAD-1']].map(([code, dep]) => ({
      path: recordPath(cwd, code), text: JSON.stringify({ code, status: 'PLANNED', depends_on: [dep] }),
    }));
    const r = runCli(t, { cwd, argv: ['build', '--all'], results: { '*': COMPLETE, 'GO-1': { ...COMPLETE, writes } } });
    assert.deepEqual(r.calls.map(c => c.featureCode), ['GO-1', 'FREE-1'], r.stdout + r.stderr);
    assert.match(r.stdout, /Held BAD-1: .*BAD-1 -> NEXT-1 -> BAD-1/);
    assert.match(r.stdout, /Held NEXT-1: .*BAD-1 -> NEXT-1 -> BAD-1/);
  });

  test('a broken record in a positional list does not let later work through after a failure', t => {
    const cwd = handKept(t, [['FREE-1', 'PLANNED']]);
    writeFileSync(recordPath(cwd, 'FREE-1'), '{');
    const r = runCli(t, { cwd, argv: ['build', '--all'], results: { '*': COMPLETE, 'PRE-1': FAILED } });
    assert.deepEqual(r.calls.map(c => c.featureCode), ['PRE-1'], r.stdout + r.stderr);
    assert.match(r.stdout, /FREE-1.*feature.json/);
    assert.match(r.stdout, /Skipping DEP-1 .*dependency PRE-1 failed/);
  });

  test('Next up follows Build all, leaves out held work and never dispatches', t => {
    const cwd = handKept(t, [['PRE-1', 'PLANNED', ['DEP-1']], ['FREE-1', 'PLANNED', ['OUT-1']], ['DEP-1', 'PLANNED']]);
    const r = runCli(t, { cwd, argv: ['roadmap'], results: { '*': COMPLETE } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.calls, []);
    assert.deepEqual([...r.stdout.matchAll(/compose build (\S+)/g)].map(m => m[1]), ['DEP-1', 'PRE-1']);
    assert.match(r.stdout, /FREE-1: waits for OUT-1/);
  });

  test('a prerequisite without any record of its own counts as finished once the sweep built it', (t) => {
    const cwd = handKept(t, [['DEP-1', 'PLANNED', ['PRE-1']]]);
    const r = runCli(t, { cwd, argv: ['build', '--all'], results: { '*': COMPLETE } });
    assert.deepEqual(r.calls.map((c) => c.featureCode), ['PRE-1', 'FREE-1', 'DEP-1'], r.stdout + r.stderr);
  });
});
