// test/gsd-supervisor.test.js
//
// COMP-GSD-6 S06: the --headless supervisor — classification + auto-resume loop.
// The child is mocked via an injected spawnRun that seeds state.json to simulate
// each attempt's outcome; sleep is a no-op so backoff doesn't slow the suite.

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEAD_PID = 999999;
const FEATURE = 'COMP-GSD-6';

let sup, state, cfgMod, cwd;

const base = (over) => ({
  feature: FEATURE, pid: DEAD_PID, mode: 'gsd', phase: 'execute',
  status: 'running', resumeReady: true,
  decomposedTasks: [{ id: 'T01', depends_on: [], description: 'a' }],
  completedTaskIds: [], ...over,
});

// Build an injected spawnRun that, on each call, writes the next scripted
// state.json and returns its exit code. Records the resume flag per attempt.
function scripted(states, calls) {
  let i = 0;
  return async ({ resume }) => {
    const s = states[Math.min(i, states.length - 1)];
    calls.push({ resume });
    i += 1;
    if (s === null) {
      // simulate a pre-checkpoint failure: remove any state, exit non-zero
      rmSync(join(cwd, '.compose', 'gsd', FEATURE, 'state.json'), { force: true });
      return { code: 1, signal: null };
    }
    state.writeGsdState(cwd, FEATURE, s);
    const code = s.status === 'complete' ? 0 : s.status === 'failed' ? 1 : 2;
    return { code, signal: null };
  };
}

// A watch that never declares hung — it waits for the abort the supervisor fires
// when the child exits. Keeps the (now default-on) watchdog from interfering with
// exit-path tests; defaultWatch's own polling is tested in gsd-watchdog.test.js.
const idleWatch = ({ signal }) =>
  new Promise((res) => {
    if (signal.aborted) return res(null);
    signal.addEventListener('abort', () => res(null), { once: true });
  });

async function run(states, opts = {}) {
  const calls = [];
  const result = await sup.runGsdHeadless(FEATURE, {
    cwd,
    spawnRun: scripted(states, calls),
    sleep: async () => {},
    watch: idleWatch,
    log: () => {},
    ...opts,
  });
  return { result, calls };
}

describe('gsd-supervisor', () => {
  beforeEach(async () => {
    sup = await import(`${REPO_ROOT}/lib/gsd-supervisor.js`);
    state = await import(`${REPO_ROOT}/lib/gsd-state.js`);
    cfgMod = await import(`${REPO_ROOT}/lib/gsd-headless-config.js`);
    cwd = mkdtempSync(join(tmpdir(), 'gsd-sup-'));
  });
  afterEach(() => rmSync(cwd, { recursive: true, force: true }));

  test('completes on first attempt', async () => {
    const { result, calls } = await run([base({ status: 'complete', phase: 'done' })]);
    assert.equal(result.status, 'complete');
    assert.equal(result.ok, true);
    assert.equal(result.attempts, 1);
    assert.equal(calls[0].resume, false, 'first attempt is fresh');
  });

  test('crash then complete → resumes (resumeReady true) and finishes', async () => {
    const { result, calls } = await run([
      base({ status: 'running', resumeReady: true }), // attempt 1: crashed (dead pid)
      base({ status: 'complete', phase: 'done' }),    // attempt 2: done
    ]);
    assert.equal(result.status, 'complete');
    assert.equal(result.attempts, 2);
    assert.equal(calls[1].resume, true, 'crash with resumeReady → --resume');
  });

  test('crash before decompose (resumeReady false) → restarts FRESH', async () => {
    const { result, calls } = await run([
      base({ status: 'running', resumeReady: false, phase: 'planning', decomposedTasks: [] }),
      base({ status: 'complete', phase: 'done' }),
    ]);
    assert.equal(result.status, 'complete');
    assert.equal(calls[1].resume, false, 'crash pre-decompose → fresh restart, not --resume');
  });

  test('budget halt does NOT auto-resume by default', async () => {
    const { result, calls } = await run([base({ status: 'budget' })]);
    assert.equal(result.status, 'budget');
    assert.equal(result.ok, false);
    assert.equal(result.attempts, 1, 'no retry — budget ceiling protected');
    assert.equal(calls.length, 1);
  });

  test('budget auto-resumes when explicitly opted in', async () => {
    const config = cfgMod.resolveHeadlessConfig({ autoResume: { budget: { enabled: true, maxAttempts: 2 } } });
    const { result, calls } = await run([
      base({ status: 'budget' }),
      base({ status: 'complete', phase: 'done' }),
    ], { config });
    assert.equal(result.status, 'complete');
    assert.equal(calls[1].resume, true);
  });

  test('a halt at the limit of the feature is never retried, also when budget retries are on', async () => {
    const { setCeiling } = await import(`${REPO_ROOT}/lib/feature-budget.js`);
    const { appendEvent } = await import(`${REPO_ROOT}/lib/dispatch-ledger.js`);
    mkdirSync(join(cwd, '.compose', 'data'), { recursive: true });
    writeFileSync(join(cwd, '.compose', 'data', 'settings.json'), JSON.stringify({ budget: { at_ceiling: 'stop' } }));
    setCeiling(join(cwd, '.compose'), FEATURE, { usd: 1, by: 'Ruze', revision: 0 });
    appendEvent(cwd, { kind: 'dispatch', dispatch_id: 'c1', site: 'build-step', agent: 'claude', outcome: 'ok', feature_code: FEATURE, usd: 3, usd_source: 'reported' });
    const config = cfgMod.resolveHeadlessConfig({ autoResume: { budget: { enabled: true, maxAttempts: 2 } } });
    const { result, calls } = await run([base({ status: 'budget' })], { config });
    assert.deepEqual([result.status, result.ok, calls.length], ['budget', false, 1]);
  });

  test('stuck retries up to maxAttempts then stops', async () => {
    const config = cfgMod.resolveHeadlessConfig({ autoResume: { stuck: { enabled: true, maxAttempts: 2 } } });
    // Always stuck → 1 initial + 2 retries = 3 attempts, then capped.
    const { result, calls } = await run([base({ status: 'stuck' })], { config });
    assert.equal(result.status, 'stuck');
    assert.equal(result.ok, false);
    assert.equal(calls.length, 3, '1 initial run + 2 retries');
  });

  test('failed is non-recoverable (no retry)', async () => {
    const { result, calls } = await run([base({ status: 'failed' })]);
    assert.equal(result.status, 'failed');
    assert.equal(result.ok, false);
    assert.equal(calls.length, 1);
  });

  test('no-state (pre-checkpoint failure) → fatal, non-recoverable', async () => {
    const { result, calls } = await run([null]);
    assert.equal(result.status, 'fatal');
    assert.equal(calls.length, 1);
  });

  test('a prior run\'s stale "complete" does NOT yield false success when the fresh child fails pre-checkpoint', async () => {
    // Emulate the Codex-flagged repro: a prior run left status:complete.
    state.writeGsdState(cwd, FEATURE, base({ status: 'complete', phase: 'done' }));
    // The fresh child clears stale state and fails before its checkpoint
    // (scripted `null` removes state.json + exits non-zero) → absent → fatal.
    const { result } = await run([null]);
    assert.equal(result.status, 'fatal', 'must not report the prior run\'s stale complete');
    assert.notEqual(result.status, 'complete');
  });

  test('pre-dispatch cumulative-budget refusal (budget.json, no state.json) → budget, not absent', async () => {
    const calls = [];
    const spawnRun = async () => {
      calls.push({});
      const dir = join(cwd, '.compose', 'gsd', FEATURE);
      mkdirSync(dir, { recursive: true });
      // refusal writes budget.json and NO state.json, exits 2
      writeFileSync(join(dir, 'budget.json'), JSON.stringify({
        feature: FEATURE, kind: 'budget', axis: 'cumulative', reason: 'spent',
      }));
      return { code: 2, signal: null };
    };
    const result = await sup.runGsdHeadless(FEATURE, { cwd, spawnRun, sleep: async () => {}, log: () => {} });
    assert.equal(result.status, 'budget', 'cumulative refusal classified as budget, not absent');
    assert.equal(result.ok, false);
    assert.equal(calls.length, 1, 'budget not auto-resumed by default');
  });

  describe('COMP-GSD-6-WATCHDOG: hung-child detection', () => {
    // A hung snapshot: running + alive pid (use this process) + stale heartbeat.
    const hungSnap = () => ({
      feature: FEATURE, status: 'running', pid: process.pid,
      resumeReady: true, heartbeatStale: true, heartbeatAt: 'frozen',
    });

    test('hung child → killed by pid + resumed → completes', async () => {
      const calls = [];
      const killed = [];
      let attempt = 0;
      let unblock = null;
      const spawnRun = async ({ resume }) => {
        attempt += 1;
        calls.push({ resume });
        if (attempt === 1) {
          state.writeGsdState(cwd, FEATURE, base({ status: 'running', pid: process.pid }));
          await new Promise((r) => { unblock = r; });   // "hang" until killed
          return { code: null, signal: 'SIGKILL' };
        }
        state.writeGsdState(cwd, FEATURE, base({ status: 'complete', phase: 'done' }));
        return { code: 0, signal: null };
      };
      const watch = async ({ signal }) =>
        attempt === 1 ? hungSnap() : new Promise((res) => signal.addEventListener('abort', () => res(null), { once: true }));
      const killChild = async (pid) => { killed.push(pid); unblock?.(); };

      const result = await sup.runGsdHeadless(FEATURE, {
        cwd, spawnRun, watch, killChild, sleep: async () => {}, log: () => {},
      });
      assert.equal(result.status, 'complete');
      assert.equal(result.attempts, 2);
      assert.deepEqual(killed, [process.pid], 'killed the hung child by its pid');
      assert.equal(calls[1].resume, true, 'hung w/ resumeReady → --resume');
    });

    test('a hung run that could not be ended closes its record in words and does not wait for ever', async () => {
      const said = [];
      const spawnRun = () => { state.writeGsdState(cwd, FEATURE, base({ status: 'running', pid: process.pid })); return new Promise(() => {}); };
      const result = await sup.runGsdHeadless(FEATURE, {
        cwd, spawnRun, watch: async () => hungSnap(), killChild: async () => false, sleep: async () => {}, log: (m) => said.push(m),
      });
      assert.deepEqual([result.status, result.ok, result.attempts], ['hung', false, 1]);
      assert.equal(state.readGsdState(cwd, FEATURE).status, 'failed');
      assert.match(said.join('\n'), /was not ended.*could not be proven/);
    });

    test('hung clears pause.json so the crash-bridge recovers from state.json', async () => {
      const gdir = join(cwd, '.compose', 'gsd', FEATURE);
      let attempt = 0, unblock = null;
      const spawnRun = async () => {
        attempt += 1;
        if (attempt === 1) {
          state.writeGsdState(cwd, FEATURE, base({ status: 'running', pid: process.pid }));
          // a stale pause.json from an earlier halt that would shadow the bridge
          writeFileSync(join(gdir, 'pause.json'), JSON.stringify({ kind: 'stuck', stale: true }));
          await new Promise((r) => { unblock = r; });
          return { code: null, signal: 'SIGKILL' };
        }
        state.writeGsdState(cwd, FEATURE, base({ status: 'complete', phase: 'done' }));
        return { code: 0, signal: null };
      };
      const watch = async ({ signal }) =>
        attempt === 1 ? { feature: FEATURE, status: 'running', pid: process.pid, resumeReady: true, heartbeatStale: true, heartbeatAt: 'x' }
                      : new Promise((res) => signal.addEventListener('abort', () => res(null), { once: true }));
      const killChild = async () => { unblock?.(); };

      await sup.runGsdHeadless(FEATURE, { cwd, spawnRun, watch, killChild, sleep: async () => {}, log: () => {} });
      assert.ok(!existsSync(join(gdir, 'pause.json')), 'stale pause.json cleared on hung-kill');
    });

    test('hung retries up to maxAttempts then terminal hung (not ok)', async () => {
      const config = cfgMod.resolveHeadlessConfig({ autoResume: { hung: { enabled: true, maxAttempts: 2 } } });
      const calls = [];
      let unblock = null;
      const spawnRun = async () => {
        calls.push({});
        state.writeGsdState(cwd, FEATURE, base({ status: 'running', pid: process.pid }));
        await new Promise((r) => { unblock = r; });
        return { code: null, signal: 'SIGKILL' };
      };
      const watch = async () => ({ feature: FEATURE, status: 'running', pid: process.pid, resumeReady: true, heartbeatStale: true, heartbeatAt: 'x' });
      const killChild = async () => { unblock?.(); };

      const result = await sup.runGsdHeadless(FEATURE, { cwd, config, spawnRun, watch, killChild, sleep: async () => {}, log: () => {} });
      assert.equal(result.status, 'hung');
      assert.equal(result.ok, false);
      assert.equal(calls.length, 3, '1 initial + 2 retries, then capped');
    });

    test('watchdog disabled → no watch, plain await spawnRun (byte-identical)', async () => {
      const config = cfgMod.resolveHeadlessConfig({ autoResume: { hung: { enabled: false } } });
      let watchCalled = false;
      const { result } = await run([base({ status: 'complete', phase: 'done' })], {
        config,
        watch: async () => { watchCalled = true; return null; },
      });
      assert.equal(result.status, 'complete');
      assert.equal(watchCalled, false, 'watch never started when hung.enabled is false');
    });
  });

  describe('classifyOutcome (pure)', () => {
    const cfg = () => cfgMod.resolveHeadlessConfig({});
    test('complete → terminal ok', () => {
      assert.deepEqual(
        sup.classifyOutcome('complete', null, cfg(), { crash: 0, stuck: 0, budget: 0 }),
        { terminal: true, status: 'complete', ok: true },
      );
    });
    test('crashed + resumeReady → resume; not ready → fresh', () => {
      const a = sup.classifyOutcome('crashed', { resumeReady: true }, cfg(), { crash: 0, stuck: 0, budget: 0 });
      assert.deepEqual({ kind: a.kind, mode: a.mode, terminal: a.terminal }, { kind: 'crash', mode: 'resume', terminal: false });
      const b = sup.classifyOutcome('crashed', { resumeReady: false }, cfg(), { crash: 0, stuck: 0, budget: 0 });
      assert.equal(b.mode, 'fresh');
    });
    test('budget terminal by default', () => {
      const r = sup.classifyOutcome('budget', null, cfg(), { crash: 0, stuck: 0, budget: 0 });
      assert.equal(r.terminal, true);
      assert.equal(r.ok, false);
    });
  });
});
