// For the v21-proof specs that press the last button: a stand-in `codex` that waits for the test, and a project whose own
// one-step pipelines use nothing else. No provider, no key. Only `agent: codex` may stand here: the Claude connector can
// fall back to a bundled program that is not the stand-in.
import { execFileSync } from 'node:child_process';
import { copyFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { makeSandbox, startServer, stopAll } from '../scripts/flows/flow-env.mjs';
import { makeFakeCodexProject } from '../test/helpers/fake-codex-project.js';
import { TS_CLI_BIN, TS_MCP_BIN } from '../test/helpers/stratum-test-bin.js';

export const pipeline = (flow, inputs, steps = ['work']) => `version: 1
contracts:
  R:
    phase: string
    outcome: string
    summary: string
flows:
  entry: ${flow}
  ${flow}:
    input:
${inputs.map(i => '      ' + i + ': string').join('\n')}
    output:
      from: \${${steps.at(-1)}.output}
      contract: R
    steps:
${steps.map((id, i) => `      - id: ${id}
${i ? `        after: [${steps[i - 1]}]\n` : ''}        agent: codex
        do: "${id.toUpperCase()} \${input.${inputs[0]}}"
        out: R
`).join('')}`;

/** A project in git with its files, this checkout's packaged server, and the stand-in agent first on its PATH. */
export async function startWorld(name, files) {
  const sb = makeSandbox(name);
  const dir = join(sb.work, 'agent'), pids = join(dir, 'pids.jsonl'), go = join(dir, 'go');
  const previous = { ...process.env };
  let server;
  const put = (path, text) => { mkdirSync(dirname(join(sb.ws, path)), { recursive: true }); writeFileSync(join(sb.ws, path), text); };
  const agents = () => existsSync(pids) ? readFileSync(pids, 'utf8').trim().split('\n').filter(Boolean).map(Number) : [];
  const stop = async () => {
    for (const pid of agents()) for (const target of [-pid, pid]) try { process.kill(target, 'SIGKILL'); } catch { /* already gone */ }
    await stopAll(server?.child);
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
    sb.remove();
  };
  try {
    mkdirSync(dir);
    const source = await makeFakeCodexProject({ featureCode: 'TEST-SOURCE', spec: '' });
    copyFileSync(source.codexPath, join(dir, 'answer.cjs'));
    await source.cleanup();
    // It waits for the file `go`. What the file says decides the end: "fail" is a program that breaks.
    writeFileSync(join(sb.agents, 'codex'), `#!/bin/sh
if [ "$1" != sandbox ]; then
  echo $$ >> '${pids}'
  while [ ! -e '${go}' ]; do sleep 0.1; done
  if [ "$(cat '${go}')" = fail ]; then echo 'The stand-in agent broke.' >&2; exit 1; fi
fi
exec '${process.execPath}' '${join(dir, 'answer.cjs')}' "$@"
`);
    chmodSync(join(sb.agents, 'codex'), 0o700);
    put('.compose/compose.json', JSON.stringify({ version: 2, capabilities: { stratum: true, lifecycle: false, guard: false } }));
    put('.gitignore', '.compose/data/\n.compose/build-stream.jsonl\n');
    for (const [path, text] of Object.entries(files)) put(path, text);
    const git = (...args) => execFileSync('git', ['-C', sb.ws, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { stdio: 'pipe' });
    git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'seed');
    mkdirSync(join(sb.work, 'flows/fg'), { recursive: true });
    Object.assign(process.env, {
      COMPOSE_API_TOKEN: randomUUID(), STRATUM_STATE_ROOT: join(sb.work, 'flows'), STRATUM_AGENT_FG_ROOT: join(sb.work, 'flows/fg'),
      COMPOSE_STRATUM_TS_MCP_BIN: TS_MCP_BIN, COMPOSE_STRATUM_TS_CLI_BIN: TS_CLI_BIN,
      COMPOSE_FAKE_CODEX_BEHAVIOR: JSON.stringify({ lanes: [{ text: '{"phase":"work","outcome":"complete","summary":"The header row is written."}' }] }),
    });
    server = await startServer(sb);
  } catch (error) { await stop(); throw error; }
  const data = name => join(sb.ws, '.compose/data', name);
  return {
    sb, base: server.base, stop, put, agents,
    finish: (how = 'done') => writeFileSync(go, how),
    json: name => existsSync(data(name)) ? JSON.parse(readFileSync(data(name), 'utf8')) : null,
    lines: name => existsSync(data(name)) ? readFileSync(data(name), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [],
    /** The whole computer stopped: server and agent are gone without a word. */
    async crash() {
      const gone = new Promise(done => server.child.once('exit', done));
      server.child.kill('SIGKILL');
      await gone;
      for (const pid of agents()) try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ }
    },
    async restart() { server = await server.restart(); },
  };
}
