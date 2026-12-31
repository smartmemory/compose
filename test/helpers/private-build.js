/**
 * Builds with the real engine and real Git, where only the agents are stand-ins. An agent writes in the folder it was
 * dispatched with and never learns another one. What a person does is written in `p.dir`, the project itself.
 */
import './git-env-scrub.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after } from 'node:test';

import { runBuild } from '../../lib/build.js';
import { listWork } from '../../lib/build-work/record.js';
import { runBuildWithAgentFactory } from './ts-agent-harness.js';
import { TS_MCP_BIN } from './stratum-test-bin.js';

export const OPTS = { skip: !existsSync(TS_MCP_BIN) && 'TS engine unavailable', timeout: 60_000 };

// 1. Small tools

export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).replace(/\n$/, '');
export const sh = (cwd, command) => execFileSync('sh', ['-c', command], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
export const put = (root, file, text) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
export const read = (root, file) => readFileSync(join(root, file), 'utf8');
export const lost = () => { throw new Error('the agent was lost'); };
export const signal = () => { let set; const reached = new Promise((done) => { set = done; }); return { set, reached }; };
export const home = (code) => (code.startsWith('BUG-') ? `docs/bugs/${code}` : `docs/features/${code}`);
/** Compose keeps these itself, in the project and outside the commit of the build. */
export const isRecord = (file) => /(^|\/)(feature|audit)\.json$/.test(file);

// The tests of every project are this one program, so that builds side by side never change PATH under each other.
const bin = mkdtempSync(join(tmpdir(), 'private-build-bin-'));
put(bin, 'pytest', '#!/bin/sh\necho "3 passed in 0.10s"\n');
chmodSync(join(bin, 'pytest'), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;
after(() => rmSync(bin, { recursive: true, force: true }));

// 2. Workflows

/**
 * Steps in order. A name that ends with `_gate` is an approval, `ship` is done by Compose itself, `fan` works in a folder of
 * its own for each thing that `lanes` lists, and `fan_gate` after it brings that work into the folder of the build.
 */
function step(id, i, steps) {
  const next = i ? `\n        after: [${steps[i - 1]}]` : '';
  if (id === 'fan') return `      - id: fan
        attempts: 2
        fanout: { over: "\${lanes.output.tasks}", dispatch: consumer, concurrency: 2, isolation: worktree, require: all, merge: sequential, steps: [{ agent: claude, do: "do fan \${item}", out: PhaseResult }] }${next}`;
  if (id.endsWith('_gate')) return `      - id: ${id}
        gate: { on_approve: ${steps[i + 1]}, on_revise: ${steps[i - 1]}, on_kill: null, max_rounds: 3 }${next}`;
  return `      - id: ${id}
        agent: claude
        do: "do ${id}"
        out: ${id === 'lanes' ? 'Lanes' : 'PhaseResult'}
        attempts: 1${next}`;
}

export const pipeline = (steps) => `version: 1
contracts:
  PhaseResult:
    phase: string
    artifact: string
    outcome: string
    summary: string
    files_changed: string[]?
    commit_hash: string?
  Lanes:
    tasks: string[]
flows:
  entry: work
  work:
    max_rounds: 3
    input:
      task: string?
      featureCode: string?
      description: string?
      implementer_agent: string?
      reviewer_agent: string?
    output:
      from: "\${${steps.at(-1)}.output}"
      contract: PhaseResult
    steps:
${steps.map(step).join('\n')}
`;

// 3. What the terminal shows, also when two builds talk at once

const listeners = new Set();
let realConsole = null;
function listen() {
  const said = [];
  if (!listeners.size) {
    realConsole = { log: console.log, warn: console.warn };
    for (const name of ['log', 'warn']) console[name] = (...words) => { for (const lines of listeners) lines.push(words.join(' ')); };
  }
  listeners.add(said);
  return { said, stop() { listeners.delete(said); if (!listeners.size) Object.assign(console, realConsole); } };
}

/**
 * What an agent does with its tools, told as a real one tells it: the request before the act, the reply after it.
 * Text is a command, [file, text] a file it writes, a function what somebody else does meanwhile.
 */
let calls = 0;
export const does = (...actions) => async function* (dir) {
  for (const action of actions) {
    if (typeof action === 'function') { action(dir); continue; }
    const command = typeof action === 'string';
    const tool_use_id = `toolu_private_${++calls}`;
    yield { type: 'tool_use', tool_use_id, tool: command ? 'Bash' : 'Write', input: command ? { command: action } : { file_path: join(dir, action[0]) }, ok: true };
    if (command) sh(dir, action); else put(dir, ...action);
    yield { type: 'tool_result', tool_use_id, ok: true, output: '' };
  }
};

// 4. The project and its builds

function files(dir, { codes, steps, record, extra }) {
  put(dir, '.compose/compose.json', JSON.stringify({ version: 2, workspaceId: 'private-build', capabilities: { stratum: true, lifecycle: true } }));
  for (const template of ['bug-fix', 'local-check']) put(dir, `pipelines/${template}.stratum.yaml`, pipeline(steps));
  for (const code of codes) {
    if (code.startsWith('BUG-')) put(dir, `${home(code)}/description.md`, `# ${code}\n`);
    else if (record) put(dir, `${home(code)}/feature.json`, JSON.stringify({ code, description: 'a check', phase: 'Phase 1', status: 'PLANNED' }, null, 2));
    else put(dir, 'ROADMAP.md', `# Roadmap\n\n## Phase 1\n\n### ${code} — a check\n\nWhat it is.\n`);
  }
  put(dir, 'pyproject.toml', '[tool.pytest.ini_options]\n');
  put(dir, '.gitignore', '.compose/data/\n.compose/*.jsonl\n');
  for (const file of ['sum.js', 'shared.js', 'old.txt', 'name.txt', 'mode.sh']) put(dir, file, `${file}: first\n`);
  put(dir, 'package.json', '{}\n');
  for (const [file, text] of Object.entries(extra)) put(dir, file, text);
}

/** The agent of one try. `work` is what it does, by step: `work.make(folder, tell, prompt, env)`, a function or a generator of events. */
function agents(work, visits) {
  return (_type, { cwd, env } = {}) => ({
    async *run(prompt) {
      const id = /do fan/.test(prompt) ? 'fan' : prompt.match(/step "([^"]+)"/)?.[1] ?? 'unknown';
      visits.push({ id, cwd });
      const told = [];
      const events = await work[id]?.(cwd, (tool, input) => told.push({ type: 'tool_use', tool, input }), prompt, env);
      if (typeof events?.next === 'function') yield* events;
      yield* told;
      const result = id === 'lanes' ? { tasks: ['one'] } : { phase: id, artifact: 'x', outcome: 'complete', summary: `${id} done` };
      yield { type: 'assistant', content: JSON.stringify(result) };
    },
    interrupt() {}, get isRunning() { return false; },
  });
}

/** @param {{ codes?: string[], steps?: string[], record?: boolean, files?: Record<string, string> }} options */
export function project(t, { codes = ['FE-1'], steps = ['make', 'check', 'ship'], record = true, files: extra = {} } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'private-build-')));
  t.after(() => {
    for (const work of listWork(dir)) if (work.root) rmSync(dirname(work.root), { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  });
  files(dir, { codes, steps, record, extra });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'user.name', 'Build Test');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'first state');

  async function build(code, work = {}, options = {}) {
    const visits = [];
    const bug = code.startsWith('BUG-');
    const terminal = listen();
    let result = null;
    let error = null;
    try {
      result = await runBuildWithAgentFactory(runBuild, code, {
        cwd: dir, connectorFactory: agents(work, visits), description: 'the sum is wrong', skipTriage: true, gateOpts: { nonInteractive: true },
        template: bug ? 'bug-fix' : 'local-check', ...(bug ? { mode: 'bug' } : {}), ...options,
      });
    } catch (caught) { error = caught; } finally { terminal.stop(); }
    const { said } = terminal;
    const rows = existsSync(join(dir, '.compose/data/build-history.jsonl'))
      ? read(dir, '.compose/data/build-history.jsonl').trim().split('\n').map((text) => JSON.parse(text)).filter((row) => row.featureCode === code) : [];
    const receipt = listWork(dir).find((item) => item.code === code && visits.some(({ cwd }) => cwd === item.cwd)) ?? null;
    return { result, error, said, visits, receipt, row: rows.at(-1), status: result?.status ?? 'failed',
      why: () => [error?.stack, result?.failureReason, receipt?.reason, ...said.slice(-12)].filter(Boolean).join('\n') };
  }
  const commits = (code) => git(dir, 'log', '--format=%H %s').split('\n').filter((text) => text.includes(`(${code}):`)).map((text) => text.split(' ')[0]);
  return {
    dir, build, commits,
    async completed(...args) { const run = await build(...args); assert.equal(run.status, 'complete', run.why()); return run; },
    async failed(...args) { const run = await build(...args); assert.notEqual(run.status, 'complete', 'this try fails'); return run; },
    /** The files of the last commit that names this item, or null. */
    commitOf(code) {
      const [sha] = commits(code);
      return sha ? git(dir, '-c', 'core.quotePath=false', 'show', '--name-only', '--no-renames', '--pretty=format:', '--first-parent', sha).split('\n').filter(Boolean).sort() : null;
    },
    receipts: (code) => listWork(dir).filter((item) => !code || item.code === code),
    head: () => git(dir, 'rev-parse', 'HEAD'),
    status: (code) => JSON.parse(read(dir, `${home(code)}/feature.json`)).status,
  };
}

// 5. The person

/** What a person does in the project: new, changed, removed, renamed and staged files. */
export function personWorks(dir) {
  put(dir, 'mine.txt', 'mine\n');
  put(dir, 'package.json', '{ "name": "mine" }\n');
  rmSync(join(dir, 'old.txt'));
  renameSync(join(dir, 'name.txt'), join(dir, 'new-name.txt'));
  chmodSync(join(dir, 'mode.sh'), 0o755);
  put(dir, 'staged.txt', 'staged\n');
  git(dir, 'add', 'staged.txt');
  put(dir, 'staged.txt', 'staged, then changed\n');
}
export const PERSONS = ['mine.txt', 'mode.sh', 'name.txt', 'new-name.txt', 'old.txt', 'package.json', 'staged.txt'];

/** Every uncommitted file as it lies there: its state, its mode, its bytes and what is staged of it. */
export function draftsOf(dir) {
  const rows = git(dir, 'status', '--porcelain', '-uall', '--no-renames', '-z').split('\0').filter(Boolean);
  return Object.fromEntries(rows.map((row) => [row.slice(3), row.slice(0, 2)]).filter(([file]) => !isRecord(file) && file !== 'ROADMAP.md').map(([file, state]) => {
    const info = lstatSync(join(dir, file), { throwIfNoEntry: false });
    const bytes = !info ? null : info.isSymbolicLink() ? readlinkSync(join(dir, file)) : readFileSync(join(dir, file), 'latin1');
    return [file, { state, mode: info ? info.mode & 0o777 : null, bytes, staged: git(dir, 'ls-files', '-s', '-z', '--', file) }];
  }).sort(([a], [b]) => (a < b ? -1 : 1)));
}

// 6. What can be seen afterwards

/** Merged, verified and cleaned up: the receipt names a commit of the branch, and the copy is gone. */
export function assertMerged(p, run) {
  const { receipt } = run;
  assert.equal(receipt?.phase, 'removed', run.why());
  assert.equal(receipt.status, 'complete');
  assert.ok(git(p.dir, 'branch', '--contains', receipt.delivery.commit).includes('main'), 'the branch holds the commit of the receipt');
  assert.equal(existsSync(receipt.root), false, 'the copy is deleted');
  for (const { cwd } of run.visits) assert.notEqual(cwd, p.dir, 'no agent worked in the project');
}

/** Not merged: the copy lies there with its reason, and the receipt claims no delivery. */
export function assertKept(p, run, reason) {
  const { receipt } = run;
  assert.equal(receipt?.phase, 'retained', run.why());
  assert.equal(receipt.delivery ?? null, null);
  assert.ok(existsSync(receipt.root), 'the copy is kept');
  if (reason) assert.match(receipt.reason, reason);
}
