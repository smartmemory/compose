// tree-wide: runs the program in a copy laid out like an install
/**
 * test/program-end.test.js: the end of a program is no wish to stop its builds (COMP-V2-ACCEPTANCE-FIXES-1, fix20 point 5).
 *
 * The real `compose start` and `compose build` with the real engine. Only the agent is a stand-in that never calls a model.
 */
import './helpers/own-port.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packagedCopy, freeTestPort } from './helpers/packaged-copy.js';
import { makeFakeCodexProject, processGroupGone, waitForReceipt } from './helpers/fake-codex-project.js';
import { recordOfFeature } from '../lib/build-record.js';
import { readBuildHistory } from '../lib/build-history.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { TS_MCP_BIN } from './helpers/stratum-test-bin.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const OPTS = { skip: (process.platform === 'win32' && 'no process groups') || (!existsSync(TS_MCP_BIN) && 'TS engine unavailable'), timeout: 240_000 };
const TOKEN = 'program-end-test';

const SPEC = `version: 1
contracts:
  Result:
    value: string
flows:
  entry: build
  build:
    max_rounds: 3
    input:
      featureCode: string
      description: string
      implementer_agent: string
      reviewer_agent: string
    output:
      from: \${last.output}
      contract: Result
    steps:
      - id: first
        agent: codex
        do: "FIRST-\${input.featureCode}."
        out: Result
      - id: work
        after: [first]
        agent: codex
        do: "WORK-\${input.featureCode}."
        out: Result
      - id: check_gate
        after: [work]
        gate: { on_approve: last, on_revise: work, on_kill: null }
      - id: last
        after: [check_gate]
        agent: codex
        do: "LAST-\${input.featureCode}."
        out: Result
`;

const lanes = (codes, sleeping) => codes.flatMap((code) => ['FIRST', 'WORK', 'LAST'].map((step) => {
  const name = `${step}-${code}`;
  return { name, match: `${name}.`, ...(sleeping.includes(name) ? { sleep: true } : {}) };
}));

async function project(t, codes, sleeping) {
  const files = Object.fromEntries(codes.map((code) => [`docs/features/${code}/feature.json`,
    JSON.stringify({ code, description: `About ${code}`, phase: 'Phase 1', status: 'PLANNED' }, null, 2)]));
  const fixture = await makeFakeCodexProject({ featureCode: codes[0], spec: SPEC, lanes: lanes(codes, sleeping), git: true, files });
  t.after(() => fixture.cleanup());
  const data = join(fixture.workspace, '.compose/data');
  const record = (code) => recordOfFeature(data, code);
  const flow = (code) => readBuildHistory(data, { limit: Infinity }).find((row) => row.featureCode === code && row.status === 'complete')?.flowId; // of the build that ended
  const runs = async (lane) => (await fixture.readAgentPids()).filter((one) => one.lane === lane);
  return { ...fixture, record, flow, runs };
}

/** Ends what a failed case left running: the first hook, before the copy kills only the start process. */
function endLast(t) {
  const started = [];
  t.after(async () => {
    for (const run of started) if (run.child.exitCode === null && run.child.signalCode === null) { run.child.kill('SIGTERM'); await run.exited; }
  });
  return started;
}

async function server(started, copy, fixture, sleeping, codes) {
  const [port, agentPort] = [await freeTestPort(), await freeTestPort()];
  const { ANTHROPIC_API_KEY, OPENAI_API_KEY, ...env } = fixture.env;
  const run = copy.start('bin/compose.js', { ...env, HOME: copy.home, COMPOSE_TARGET: fixture.workspace, PORT: String(port), COMPOSE_PORT: String(port), AGENT_PORT: String(agentPort),
    COMPOSE_API_TOKEN: TOKEN, COMPOSE_FAKE_CODEX_BEHAVIOR: JSON.stringify({ lanes: lanes(codes, sleeping) }) }, ['start']);
  started.push(run);
  await waitForReceipt(() => /Compose server running on/.test(run.output()), 'the server', { timeout: 60_000, diagnostics: run.output });
  const call = async (path, body) => {
    const answer = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { 'content-type': 'application/json', 'x-compose-token': TOKEN },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
    return answer.json();
  };
  const see = (read, what) => waitForReceipt(read, what, { timeout: 60_000, diagnostics: run.output });
  return {
    ...run, call, see,
    build: (code) => { call('/api/build/start', { featureCode: code, mode: 'feature' }).catch(() => {}); }, // answers when the run has ended
    shown: async (code) => { const { state, others } = await call('/api/build/state'); return [state, ...others].find((one) => one?.featureCode === code); },
    question: async (code) => {
      const flow = fixture.record(code)?.flowId;
      const list = await call('/api/vision/gates?status=all');
      return (list.gates ?? list).find((gate) => flow && gate.flowId === flow && gate.status === 'pending');
    },
    async ends(signal, { all = false } = {}) {
      if (all) for (const pid of [run.child.pid, ...JSON.parse(readFileSync(join(copy.install, '.compose-supervisor.pid'), 'utf8')).children.map((one) => one.pid)]) process.kill(pid, signal);
      else run.child.kill(signal);
      await see(() => run.child.exitCode !== null || run.child.signalCode, 'the end of the server');
    },
  };
}

for (const [signal, codes, all] of [['SIGTERM', ['END-A', 'END-B'], false], ['SIGINT', ['END-A', 'END-B', 'END-C'], true], ['SIGHUP', ['END-A', 'END-B'], true]]) {
  test(`${signal} ends the server: its ${codes.length} builds are interrupted, no agent is left, and each goes on after the start`, OPTS, async (t) => {
    const started = endLast(t);
    const copy = packagedCopy(t);
    const sleeping = codes.filter((code) => code !== 'END-B').map((code) => `WORK-${code}`); // B waits at its question
    const p = await project(t, codes, sleeping);
    const one = await server(started, copy, p, sleeping, codes);
    for (const code of codes) {
      one.build(code);
      await one.see(async () => (code === 'END-B' ? await one.question(code) : (await p.runs(`WORK-${code}`)).length === 1), `${code} at work`);
    }
    const flows = codes.map((code) => p.record(code).flowId);

    await one.ends(signal, { all });
    assert.equal(one.output().split('Starting api-server').length, 2, 'one signal ends Compose, the server is not started again');
    assert.deepEqual((await p.readAgentPids()).filter(({ pid }) => !processGroupGone(pid)), [], 'no agent outlives the server');
    for (const code of codes) assert.equal(p.record(code).status, 'running', `${code} was not cancelled by anybody`);

    const two = await server(started, copy, p, [], codes);
    for (const code of codes) assert.equal((await two.shown(code))?.status, 'interrupted', `${code} is shown as interrupted`);
    for (const code of codes) two.build(code);
    for (const code of codes) {
      const gate = await two.see(() => two.question(code), `the question of ${code}`);
      await two.see(async () => (await two.shown(code))?.status !== 'interrupted', `${code} going on`);
      const answer = await two.call(`/api/vision/gates/${encodeURIComponent(gate.id)}/resolve`, { outcome: 'approve', reviewVersion: gate.reviewVersion, workspaceId: deriveId({ root: p.workspace }).id });
      assert.ok(!answer.error, JSON.stringify(answer));
    }
    for (const code of codes) await two.see(async () => (await p.runs(`LAST-${code}`)).length === 1 && Boolean(p.flow(code)), `the end of ${code}`);
    assert.deepEqual(codes.map(p.flow), flows, 'the same runs');
    for (const code of codes) {
      assert.equal((await p.runs(`FIRST-${code}`)).length, 1, `the finished step of ${code} was not done again`);
      assert.equal((await p.runs(`WORK-${code}`)).length, code === 'END-B' ? 1 : 2, `the broken off step of ${code} was done once more`);
    }
    await two.ends('SIGTERM');
  });
}

// Python 3.9, which a Mac brings along, waits forever at the end of its program unless the reader says that it is over.
const TERMINAL = `import os, pty, sys
def read(fd):
    data = os.read(fd, 1024)
    if not data: raise OSError('the program has ended')
    return data
pty.spawn(sys.argv[1:], read)`;

test('in a real terminal: compose start --pair-browser prints its code, and one Ctrl+C ends Compose', OPTS, async (t) => {
  const copy = packagedCopy(t);
  const run = spawn('python3', ['-c', TERMINAL, process.execPath, join(copy.install, 'bin/compose.js'), 'start', '--pair-browser'], {
    cwd: copy.project, stdio: ['pipe', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, HOME: copy.home, COMPOSE_TARGET: copy.project, COMPOSE_PACKAGED_UI: '1', PORT: String(await freeTestPort()), AGENT_PORT: String(await freeTestPort()) },
  });
  let output = '';
  for (const out of [run.stdout, run.stderr]) out.on('data', (chunk) => { output += chunk; });
  const exited = new Promise((done) => run.once('exit', done));
  t.after(async () => { run.kill('SIGKILL'); await exited; });
  await waitForReceipt(() => /Compose server running on/.test(output), 'the server', { timeout: 60_000, diagnostics: () => output });
  assert.match(output, /Private browser pairing code \(5 minutes, one use\): \S+/);
  run.stdin.write('\x03');
  await exited;
  assert.equal(output.split('Starting api-server').length, 2, output);
  assert.match(output, /SIGINT received, shutting down gracefully/);
});

for (const [signal, code, status] of [['SIGINT', 130, 'aborted'], ['SIGHUP', 129, 'running']]) {
  test(`${signal} to every program of the terminal of a build: ${status === 'aborted' ? 'the build is stopped' : 'it is interrupted'}, its agent is gone`, OPTS, async (t) => {
    const p = await project(t, ['TERM-A'], ['WORK-TERM-A']);
    const child = spawn(process.execPath, [join(REPO, 'bin/compose.js'), 'build', 'TERM-A', '--skip-triage', '--non-interactive'],
      { cwd: p.workspace, env: p.env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let output = '';
    for (const out of [child.stdout, child.stderr]) out.on('data', (chunk) => { output += chunk; });
    const exited = new Promise((done) => child.once('exit', done));
    t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } });
    await waitForReceipt(async () => (await p.runs('WORK-TERM-A')).length === 1, 'the step', { timeout: 60_000, diagnostics: () => output });
    process.kill(-child.pid, signal); // as a terminal does: to the whole group
    assert.equal(await exited, code, output);
    assert.deepEqual((await p.readAgentPids()).filter(({ pid }) => !processGroupGone(pid)), []);
    assert.equal(p.record('TERM-A').status, status, output);
    if (status === 'aborted') assert.doesNotMatch(output, /flow cancel:/, 'the engine confirmed the end');
  });
}
