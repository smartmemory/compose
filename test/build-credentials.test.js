/** Nothing that a build starts gets a credential it does not need: no key of the server, no key of the person. */
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { withBuildIdentity, selectBuildWork } from '../lib/build-identity.js';
import { estimateBisectCost } from '../lib/bug-bisect.js';
import { buildEnvironment, guardFlowCommands, runCheckedCommand } from '../lib/build-work/commands.js';
import { sealWork } from '../lib/build-work/seal.js';
import { carryPolicy } from '../lib/build-work/setup.js';
import { credentialsIn, engineLogins } from '../lib/command-environment.js';
import { gitSync } from '../lib/git-process.js';
import { runLocalClaudeAgent } from '../lib/local-claude-connector.js';
import { runProjectCheck } from '../lib/preflight.js';
import { StratumMcpClient } from '../lib/stratum-mcp-client.js';
import { createAgentApp } from '../server/agent-workspace.js';
import { cleanSpawnEnv } from '../server/spawn-env.js';
import { verifyCompletionEvidence, verifyCompletionEvidenceAsync } from '../server/lifecycle-guard.js';
import { fixtureWork, project, put, read } from './helpers/build-work.js';

const MADE_UP = { COMPOSE_API_TOKEN: 'made-up-server', VITE_COMPOSE_API_TOKEN: 'made-up-page', GH_TOKEN: 'made-up-gh', SHOP_API_KEY: 'made-up-shop',
  DB_PASSWORD: 'made-up-db', SHOP_DSN: 'postgres://shop:made-up-dsn@localhost/shop', SHOP_URL: 'https://made-up-user@shop.example/x',
  ANTHROPIC_API_KEY: 'made-up-anthropic', OPENAI_API_KEY: 'made-up-openai', CLAUDE_CODE_OAUTH_TOKEN: 'made-up-claude', AWS_SECRET_ACCESS_KEY: 'made-up-aws' };
const PLAIN = { SHOP_COLOUR: 'blue', MAX_OUTPUT_TOKENS: '4000', TOKENIZERS_PARALLELISM: 'false', COMPOSE_REMOTE_AUTH: 'enabled' };

const inBuild = (work, run) => withBuildIdentity(() => { selectBuildWork(work); return run(); });

/** The copy of a build in a program that holds made-up credentials, and what a command of the build saw of them. */
function world(t) {
  const before = { ...process.env };
  Object.assign(process.env, MADE_UP, PLAIN);
  t.after(() => { for (const name of Object.keys({ ...MADE_UP, ...PLAIN })) if (name in before) process.env[name] = before[name]; else delete process.env[name]; });
  const work = fixtureWork(t, project(t));
  carryPolicy(work);
  put(work.root, 'seen.sh', '#!/bin/sh\nenv | grep -E "made-up|SHOP_COLOUR" | cut -d= -f1 | sort | tr "\\n" " " > seen\n');
  chmodSync(join(work.root, 'seen.sh'), 0o755);
  return work;
}

const sites = {
  'a command of the build': work => runCheckedCommand('./seen.sh', { cwd: work.root, stdio: 'pipe' }),
  'a check of the project': work => assert.equal(runProjectCheck({ id: 'seen', command: ['./seen.sh'] }, work.root).ok, true),
  'the time sample of a bisect': work => estimateBisectCost(work.root, './seen.sh', 'HEAD..HEAD'),
  'the test command of a completion': work => verifyCompletionEvidence({ commitSha: 'HEAD', cwd: work.root, testCommand: ['./seen.sh'] }),
  'the test command of a late completion': work => verifyCompletionEvidenceAsync({ commitSha: 'HEAD', cwd: work.root, testCommand: ['./seen.sh'] }),
  'a program that Git starts': work => assert.equal(gitSync(['-c', 'alias.seen=!./seen.sh', 'seen'], { cwd: work.root }).status, 0),
};
for (const [name, run] of Object.entries(sites)) {
  test(name + ' sees no credential', async t => {
    const work = world(t);
    await inBuild(work, () => run(work));
    assert.equal(read(work.root, 'seen'), 'SHOP_COLOUR ');
  });
}

test('a hook of the project sees no credential', t => {
  const work = world(t);
  put(work.project, '.git/hooks/pre-commit', '#!/bin/sh\n./seen.sh && mv seen .git/seen\n');
  chmodSync(join(work.project, '.git/hooks/pre-commit'), 0o755);
  carryPolicy(work);
  sealWork(work);
  assert.equal(read(work.root, '.git/seen'), 'SHOP_COLOUR ');
});

test('the engine holds the logins of the agents, and a command that it starts does not get them', t => {
  const work = world(t);
  const [step] = YAML.parse(guardFlowCommands(YAML.stringify({ flows: { build: { steps: [{ evaluate: { command: './seen.sh' } }] } } }))).flows.build.steps;
  inBuild(work, () => {
    const env = buildEnvironment(process.env, engineLogins(process.env));
    assert.deepEqual(Object.keys(MADE_UP).filter(name => name in env), ['OPENAI_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']);
    execFileSync('/bin/sh', ['-c', step.evaluate.command], { cwd: work.root, env, stdio: 'pipe' }); // as the engine does
  });
  assert.equal(read(work.root, 'seen'), 'SHOP_COLOUR ');
});

test('Stratum starts with the logins of the agents only', async t => {
  const work = world(t);
  put(work.root, 'engine.mjs', "import { writeFileSync } from 'node:fs';\nwriteFileSync('engine.json', JSON.stringify(Object.keys(process.env)));\n");
  await inBuild(work, () => assert.rejects(new StratumMcpClient().connect({ command: process.execPath, args: ['engine.mjs'], cwd: work.root })));
  const seen = JSON.parse(read(work.root, 'engine.json'));
  assert.deepEqual(Object.keys(MADE_UP).filter(name => seen.includes(name)).sort(), ['CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY']);
  assert.deepEqual(Object.keys(PLAIN).filter(name => !seen.includes(name)), []);
});

test('Claude gets its own login and nothing of another provider', async t => {
  const work = world(t);
  let seen;
  const query = ({ options }) => { seen = Object.keys(options.env); throw new Error('far enough'); };
  await inBuild(work, () => assert.rejects(runLocalClaudeAgent('hello', { query, cwd: work.root }), /far enough/));
  assert.deepEqual(Object.keys(MADE_UP).filter(name => seen.includes(name)), ['CLAUDE_CODE_OAUTH_TOKEN']);
});

// COMPOSE_API_TOKEN opens the decisions of the person, and an agent is not the person, whoever started it.
const SERVER_KEY = /COMPOSE_API_TOKEN$/;
const outside = {
  'Stratum': async work => {
    put(work.root, 'engine.mjs', "import { writeFileSync } from 'node:fs';\nwriteFileSync('engine.json', JSON.stringify(Object.keys(process.env)));\n");
    await assert.rejects(new StratumMcpClient().connect({ command: process.execPath, args: ['engine.mjs'], cwd: work.root }));
    return JSON.parse(read(work.root, 'engine.json'));
  },
  'Claude by its own connector': async work => {
    let seen;
    await assert.rejects(runLocalClaudeAgent('hello', { query: ({ options }) => { seen = Object.keys(options.env); throw new Error('far enough'); }, cwd: work.root }), /far enough/);
    return seen;
  },
  'the session on the page': async work => {
    let seen;
    const { app, close } = createAgentApp({ query: ({ options }) => { seen = Object.keys(options.env); return (async function* () { /* says nothing */ })(); } });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/agent/session`, { method: 'POST', body: JSON.stringify({ prompt: 'hello' }),
      headers: { 'content-type': 'application/json', 'x-compose-token': MADE_UP.COMPOSE_API_TOKEN, 'x-compose-project-root': work.project } });
    const text = await res.text();
    server.close();
    close();
    assert.equal(res.status, 200, text);
    return seen;
  },
  'an agent, a summary or a journal entry that the server starts': async () => Object.keys(cleanSpawnEnv()),
};
for (const [name, seenBy] of Object.entries(outside)) {
  test(name + ' gets everything outside a build but the key of the server', async t => {
    const work = world(t);
    put(work.project, '.compose/compose.json', '{"version":1}\n');
    const seen = await seenBy(work);
    assert.deepEqual(seen.filter(one => SERVER_KEY.test(one)), []);
    assert.deepEqual(['GH_TOKEN', 'SHOP_API_KEY', ...Object.keys(PLAIN)].filter(one => !seen.includes(one)), []);
  });
}

test('the key of a cloud goes to Claude only when the person chose that cloud', () => {
  const env = { AWS_SECRET_ACCESS_KEY: 'made-up' };
  assert.deepEqual(credentialsIn(env, engineLogins(env)), ['AWS_SECRET_ACCESS_KEY']);
  assert.deepEqual(credentialsIn(env, engineLogins({ ...env, CLAUDE_CODE_USE_BEDROCK: '1' })), []);
});

test('the person can give a build one credential by name, but never the key of the server', t => {
  t.after(() => delete process.env.COMPOSE_BUILD_KEEP_ENV);
  process.env.COMPOSE_BUILD_KEEP_ENV = 'SHOP_API_KEY, COMPOSE_API_TOKEN';
  assert.deepEqual(credentialsIn({ SHOP_API_KEY: 'x1', DB_PASSWORD: 'x2', COMPOSE_API_TOKEN: 'x3' }), ['DB_PASSWORD', 'COMPOSE_API_TOKEN']);
});

test('settings of Git stay unless one of them signs in', () => {
  const set = value => ({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: value });
  assert.equal(credentialsIn(set('AUTHORIZATION: basic bWFkZTp1cA==')).length, 3);
  assert.deepEqual(credentialsIn({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '/work' }), []);
});

test('outside a build nothing is taken away', t => {
  world(t);
  assert.equal(buildEnvironment(), process.env);
});
