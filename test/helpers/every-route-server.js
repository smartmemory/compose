/**
 * The real server on a made-up project, for the test that asks every mounted route without a sign of the person. The programs it
 * could start are stand-ins that only write down that they were started. `ask` says what a request changed or started.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, put } from './build-work.js';
import { pollUntil } from './poll-until.js';

const compose = fileURLToPath(new URL('../..', import.meta.url));
export const KEY = 'the-person';
export const CODE = 'MADE-1';
export const SESSION = 'made-up-session';
const PROGRAMS = ['claude', 'codex', 'devin', 'gh', 'npm', 'npx', 'python3', 'open', 'osascript', 'ssh', 'curl', 'stratum'];
/** What Git may do for a read. Everything else counts as something started. */
const GIT_READS = /^git (-C \S+ |-c \S+ |--no-optional-locks )*(rev-parse|symbolic-ref -q|status|log|show|diff|ls-files|cat-file|rev-list|merge-base|for-each-ref|config --get|config --includes --name-only --list -z|branch --show-current|check-ignore|--version|worktree list|remote get-url|ls-tree|grep)\b/;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Stand-ins under `bin` that add a line to `log`. Git does its work as well. */
function standIns(bin, log) {
  const note = name => `{ printf '%s ' ${name} "$@" | tr '\\n' ' '; echo; } >> '${log}'\n`;
  // The line in `log` comes last: who sees it can read the names too.
  const add = (name, rest, before = '') => { writeFileSync(join(bin, name), '#!/bin/sh\n' + before + note(name) + rest); chmodSync(join(bin, name), 0o755); };
  mkdirSync(bin);
  for (const name of PROGRAMS) add(name, "echo '{}'\n", `env | cut -d= -f1 | tr '\\n' ' ' >> '${log}-env'\n`); // the names, never a value
  add('git', `exec '${execFileSync('which', ['git'], { encoding: 'utf8' }).trim()}' "$@"\n`);
  symlinkSync(process.execPath, join(bin, 'node'));
  writeFileSync(log, '');
}

const ROADMAP = `# Roadmap\n\n## Phase 1: Made up — PLANNED\n\n| # | Feature | Item | Status |\n|---|---------|------|--------|\n| 1 | ${CODE} | Made up work | PLANNED |\n`;
const PIPELINE = '# metadata:\n#   id: made-up\n#   name: Made up\nversion: "0.3"\nflows:\n  main:\n    steps:\n      - id: a\n        agent: claude\n        intent: x\n';

function fillProject(root, home, wiki) {
  put(root, '.compose/compose.json', JSON.stringify({ version: 1, capabilities: { stratum: true }, project: { id: 'made-up', name: 'made-up' }, projects: { roots: [root] },
    wiki: { enabled: true, tokenEnv: 'MADE_UP_WIKI_TOKEN', baseUrl: wiki } }));
  put(root, '.gitignore', '.compose/data/\n');
  put(root, 'ROADMAP.md', ROADMAP);
  put(root, `docs/features/${CODE}/feature.json`, JSON.stringify({ code: CODE, description: 'Made up work', status: 'PLANNED', created: '2026-12-28', updated: '2026-12-28' }));
  put(root, `docs/features/${CODE}/design.md`, '# Made up work\n');
  put(root, `docs/features/${CODE}/blueprint.md`, '# Blueprint\n');
  put(root, 'pipelines/mine.stratum.yaml', PIPELINE);
  git(root, 'init', '-qb', 'main');
  git(root, 'config', 'user.name', 'Route Test');
  git(root, 'config', 'user.email', 'test@example.invalid');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  put(home, `records/some-project/${SESSION}.jsonl`, '{"type":"user"}\n');
}

/** The kept folder of a build, made by a process whose home is the made-up one. */
function buildFolder(root, home) {
  const script = `import { fixtureWork } from ${JSON.stringify(import.meta.url.replace('every-route-server', 'build-work'))};
    import { checkpoint } from ${JSON.stringify(new URL('../../lib/build-work/record.js', import.meta.url).href)};
    const work = fixtureWork({ after() {} }, ${JSON.stringify(root)}, 'MADE-2'); checkpoint(work, 'held'); console.log(work.id);`;
  return execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, HOME: home } }).trim();
}

/** Every file under `folders`, with what is in it. */
function contents(folders) {
  const found = new Map();
  const walk = folder => {
    for (const name of readdirSync(folder)) {
      const file = join(folder, name);
      let about; try { about = lstatSync(file); } catch { continue; } // gone meanwhile
      if (about.isDirectory()) { found.set(file + '/', ''); walk(file); }
      else try { found.set(file, about.isFile() ? createHash('sha1').update(readFileSync(file)).digest('hex') : 'link'); } catch { /* gone meanwhile */ }
    }
  };
  folders.forEach(walk);
  return found;
}
const differences = (a, b, base) => [...new Set([...a.keys(), ...b.keys()])].filter(name => a.get(name) !== b.get(name)).map(name => 'wrote ' + name.slice(base.length + 1));

/** Removes `folder`. A stand-in the server started can outlive it by a moment and add a file meanwhile, so that alone is tried again. */
export async function removeFolder(folder) {
  for (let left = 25; ; left--) {
    try { return rmSync(folder, { recursive: true, force: true }); } catch (error) { if (error.code !== 'ENOTEMPTY' || !left) throw error; }
    await pause(200);
  }
}

/** Answers for the agent server and for the wiki. */
async function neighbour(t) {
  const server = createServer((_req, res) => { res.setHeader('content-type', 'application/json'); res.end('{"ok":true,"id":"made-up"}'); }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return server.address().port;
}

/** A stand-in for the Cadence checkout: its two screens' addresses start the one program the real one starts for them. */
function standInCadence(base) {
  const ui = join(base, 'cadence', 'ui');
  put(ui, 'src/index.ts', '');
  put(ui, 'server/handler.mjs', `import { execFile } from 'node:child_process';
export const runCommand = () => {};
export const createHandler = ({ scriptsDir }) => (req, res) => {
  const answer = body => { res.setHeader('content-type', 'application/json'); res.end(body); };
  if (!['/api/belt', '/api/fleet'].includes(req.url.split('?')[0])) return answer('{}');
  execFile('python3', [scriptsDir + '/owner_queue.py', 'list', '--json'], () => answer('{"units":[]}'));
};
`);
  return ui;
}

async function start(stops, base, agentPort, openAgain, cadence) {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const at = name => join(base, name);
  const child = spawn(process.execPath, ['--import', './test/helpers/every-route-preload.mjs', 'server/index.js'], { cwd: compose, stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: at('bin') + ':/usr/bin:/bin', HOME: at('home'), TMPDIR: at('tmp'), NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', COMPOSE_TARGET: at('project'), PORT: String(port), COMPOSE_PORT: String(port),
      AGENT_PORT: String(agentPort), COMPOSE_PACKAGED_UI: '1', MADE_UP_WIKI_TOKEN: 'made-up', COMPOSE_HOST: '127.0.0.1', COMPOSE_API_TOKEN: KEY, CC_PROJECTS_ROOT: at('home/records'), COMPOSE_TEST_ROUTES: at('routes.json'), COMPOSE_TEST_STARTED: at('started'), COMPOSE_TEST_OPEN_AGAIN: openAgain ?? '',
      COMPOSE_CADENCE_UI_DIR: cadence } });
  let said = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', chunk => { said += chunk; });
  stops.push(async () => { if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); } });
  for (let left = 300; !existsSync(at('routes.json')); left--) {
    if (!left || child.exitCode !== null) throw new Error('The server did not start: ' + said.slice(-2000));
    await pause(100);
  }
  return { url: 'http://127.0.0.1:' + port, said: () => said };
}

/** One request. A stream is left after its first line. */
async function request(url, method, path, body, headers) {
  const stop = new AbortController();
  const late = setTimeout(() => stop.abort(), 10_000);
  try {
    const res = await fetch(url + path, { method, signal: stop.signal, headers: { 'content-type': 'application/json', ...headers }, ...(body && { body: JSON.stringify(body) }) });
    const text = /event-stream/.test(res.headers.get('content-type') ?? '') ? '' : await res.text();
    return { status: res.status, text };
  } finally { clearTimeout(late); stop.abort(); }
}

/**
 * A running server with work, an open approval, a build folder and a session that has enough in it for a journal entry.
 * Whether Cadence is there is said here, never found out from the folder Compose lies in.
 */
export async function everyRouteServer(t, { openAgain, withProposal = false, withCadence = false } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'every-route-')));
  // Clean-up runs in the order it was registered: the server stops first, or it still writes while its folder goes.
  const stops = [];
  t.after(async () => { for (const stop of stops) await stop(); await removeFolder(base); });
  const [root, home] = [join(base, 'project'), join(base, 'home')];
  for (const name of ['project', 'home', 'tmp']) mkdirSync(join(base, name));
  standIns(join(base, 'bin'), join(base, 'started'));
  const agentPort = await neighbour(t);
  fillProject(root, home, 'http://127.0.0.1:' + agentPort);
  const work = buildFolder(root, home);
  const { url, said } = await start(stops, base, agentPort, openAgain, withCadence ? standInCadence(base) : 'none');
  let named = {};
  const asPerson = async (method, path, body) => {
    const { status, text } = await request(url, method, path, body, { ...named, 'x-compose-token': KEY });
    if (status >= 300) throw new Error(`${method} ${path} answered ${status}: ${text}`);
    return JSON.parse(text);
  };
  named = { 'x-compose-workspace-id': (await asPerson('GET', '/api/workspace')).id };
  const known = (await asPerson('GET', '/api/vision/items')).items.find(item => (item.lifecycle?.featureCode ?? item.featureCode) === CODE);
  const gate = await asPerson('POST', '/api/vision/gates', { flowId: 'flow-1', stepId: 'step-1', itemId: known.id });
  await asPerson('POST', '/api/session/start', { source: 'startup', sessionId: SESSION, featureCode: CODE });
  for (let n = 0; n < 24; n++) await asPerson('POST', '/api/agent/activity', { tool: 'Read', input: { file_path: join(root, 'ROADMAP.md') }, sessionId: SESSION });

  const { code } = await asPerson('POST', '/api/auth/pair/init', {});
  const { cut } = await asPerson('GET', '/api/roadmap/reader');

  let proposal;
  if (withProposal) {
    // Ask both planning reads about an actual saved draft. The route walk below
    // must leave this record untouched, even when given the proposal's real ID.
    const plan = await asPerson('GET', '/api/roadmap/reader/plan?cut=' + encodeURIComponent(cut));
    const target = plan.records.find(row => row.id.work === CODE).id;
    const saved = await asPerson('POST', '/api/research/proposals', {
      request: '10000000-0000-4000-8000-000000000001', source: plan.revision,
      content: { name: 'First proposal', brief: 'Check the selected work', target, workers: 1, machine: null, items: [], outputs: [] },
    });
    proposal = saved.id;
  }

  const folders = [root, home, join(base, 'tmp')];
  const started = () => readFileSync(join(base, 'started'), 'utf8').split('\n').filter(line => line && !GIT_READS.test(line));
  const state = async () => (await Promise.all(['/api/vision/items', '/api/vision/gates', '/api/session/current', '/api/session/history', '/api/settings', '/api/project'].map(path => request(url, 'GET', path)))).map(({ text }) => text);
  const look = async () => ({ files: contents(folders), lines: started().length, state: await state() });
  let seen = await look();
  // Quiet means four looks in a row, 300 ms apart, that found nothing new. A look that fails ends the start at once.
  let calm = 0;
  await pollUntil(async () => {
    const now = await look();
    calm = differences(seen.files, now.files, base).length || now.lines !== seen.lines ? 0 : calm + 1;
    seen = now;
    return calm >= 4;
  }, 'the server to come to rest after its start', { timeoutMs: 120_000, intervalMs: 300, rethrow: () => true });

  /** What changed since the last look. `wait` ms for what a request leaves running. */
  async function changes(wait = 0) {
    if (wait) await pause(wait);
    const now = await look();
    const found = [...differences(seen.files, now.files, base), ...started().slice(seen.lines).map(line => 'started ' + line.trim()), ...(now.state.join() === seen.state.join() ? [] : ['changed what the server holds'])];
    seen = now;
    return found;
  }
  return {
    routes: JSON.parse(readFileSync(join(base, 'routes.json'), 'utf8')), changes, said, asPerson, root, home, url,
    queueRead: withCadence ? `started python3 ${home}/.claude/scripts/owner_queue.py list --json` : null,
    environmentNames: () => readFileSync(join(base, 'started-env'), 'utf8').split(' '),
    names: { item: known.id, gate: gate.id, work, code, cut, proposal },
    ask: async (method, path, body, { wait, headers } = {}) => ({ ...await request(url, method, path, body, { ...named, ...headers }), changed: await changes(wait) }),
  };
}
