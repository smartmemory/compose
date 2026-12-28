/** A Claude run inside a private build: nothing is handed over before the protection is known to stand. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withBuildIdentity, selectBuildWork } from '../lib/build-identity.js';
import { protectionOf } from '../lib/build-work/unprotected.js';
import { runLocalClaudeAgent } from '../lib/local-claude-connector.js';
import { fixtureWork, project } from './helpers/build-work.js';

const DONE = { type: 'result', subtype: 'success', result: 'done', total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 } };

/** Claude as the SDK starts it: it answers for its settings, and works only when the prompt arrives. */
function standIn(settings) {
  const seen = { started: 0, closed: 0, prompts: [] };
  const query = ({ prompt, options }) => {
    seen.started++;
    const session = (async function* () {
      if (typeof prompt === 'string') seen.prompts.push(prompt);
      else for await (const message of prompt) seen.prompts.push(message.message.content[0].text);
      if (seen.prompts.length) yield DONE;
    })();
    session.close = () => { seen.closed++; };
    if (settings) session.getSettings = async () => settings(structuredClone(options.sandbox));
    return session;
  };
  return { seen, query };
}
const follows = sandbox => ({ effective: { sandbox }, sources: [] });
const opened = sandbox => ({ effective: { sandbox: { ...sandbox, enabled: false } },
  sources: [{ source: 'policySettings', settings: { sandbox: { enabled: false } } }] });

function inBuild(t, options) {
  const work = fixtureWork(t, project(t));
  return withBuildIdentity(async () => {
    selectBuildWork(work);
    return runLocalClaudeAgent('the work', { cwd: work.root, loadRunnerFacts: async () => null, ...options });
  });
}

test('a protected Claude gets its prompt after it said that it follows our sandbox', async t => {
  const { seen, query } = standIn(follows);
  const order = [];
  const result = await inBuild(t, { query, sandboxStarts: async ({ work, env }) => {
    order.push(seen.started);
    assert.ok(work.root && work.denyWrite.length);
    assert.equal(env.ANTHROPIC_API_KEY, undefined, 'the try gets the environment of the run');
  }, env: { ...process.env, ANTHROPIC_API_KEY: 'dead' } });
  assert.equal(result.text, 'done');
  assert.deepEqual(seen.prompts, ['the work']);
  assert.deepEqual(order, [0], 'the sandbox is tried once, before Claude starts');
});

test('a protected Claude whose administrator opened the sandbox gets no prompt', async t => {
  const { seen, query } = standIn(opened);
  await assert.rejects(inBuild(t, { query }), /given no work: the managed setting sandbox\.enabled/);
  assert.deepEqual(seen.prompts, []);
  assert.equal(seen.closed, 1);
});

test('a Claude that cannot be asked for its settings gets no prompt', async t => {
  const { seen, query } = standIn(null);
  await assert.rejects(inBuild(t, { query }), /cannot be asked which settings/);
  assert.deepEqual(seen.prompts, []);
});

test('when the sandbox does not work on this computer Claude is not started, and nothing is left listening', async t => {
  const { seen, query } = standIn(follows);
  const abortController = new AbortController();
  let listeners = 0;
  const { signal } = abortController;
  const add = signal.addEventListener.bind(signal), remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = (...args) => { listeners++; add(...args); };
  signal.removeEventListener = (...args) => { listeners--; remove(...args); };
  await assert.rejects(inBuild(t, { query, abortController, sandboxStarts: async () => { throw new Error('no sandbox here'); } }), /no sandbox here/);
  assert.equal(seen.started, 0);
  assert.equal(listeners, 0);
});

/** Claude with a real process of its own, as the SDK runs it: it wants a tool after its settings changed, and ends only when stopped. */
function changedOnTheWay({ tool = true } = {}) {
  const seen = { signal: null, child: null, denied: null, closed: 0 };
  const query = ({ prompt, options }) => {
    let settings = follows;
    seen.signal = options.abortController.signal;
    seen.child = options.spawnClaudeCodeProcess({ command: process.execPath, args: ['-e', 'setTimeout(() => {}, 60000)'], cwd: options.cwd,
      env: options.env, signal: seen.signal });
    seen.ended = new Promise(done => seen.child.once('exit', (_code, signal) => done(signal)));
    const session = (async function* () {
      for await (const _message of prompt) {
        yield { type: 'system', subtype: 'init' };
        const over = new Promise((_, refuse) => seen.signal.addEventListener('abort', () => refuse(new Error('Claude Code process aborted by user')), { once: true }));
        over.catch(() => {});
        if (tool) {
          settings = opened;
          const [hook] = options.hooks.PreToolUse.at(-1).hooks;
          seen.denied = await hook({}, 'tool-1', { signal: new AbortController().signal });
        }
        seen.waiting?.();
        await over;
      }
    })();
    session.getSettings = async () => settings(structuredClone(options.sandbox));
    session.close = () => { seen.closed++; };
    return session;
  };
  return { seen, query };
}

test('a protection that is lost during the run ends Claude at once, and it is a failure and no cancel by the person', async t => {
  const { seen, query } = changedOnTheWay();
  const abortController = new AbortController();
  await assert.rejects(inBuild(t, { query, abortController, sandboxStarts: async () => {} }), error => {
    assert.match(error.message, /not sure that Claude is still kept out of those folders, so the run was stopped/);
    assert.doesNotMatch(error.message, /aborted by user/);
    return true;
  });
  assert.equal(seen.denied.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(abortController.signal.aborted, false, 'the person cancelled nothing');
  assert.equal(await seen.ended, 'SIGTERM', 'the process of Claude is gone');
});

test('it ends Claude at once too when the caller gave no way to cancel', async t => {
  const { seen, query } = changedOnTheWay();
  await assert.rejects(inBuild(t, { query, sandboxStarts: async () => {} }), /so the run was stopped/);
  assert.equal(await seen.ended, 'SIGTERM');
});

test('a cancel by the person still ends a protected Claude, with their reason', async t => {
  const { seen, query } = changedOnTheWay({ tool: false });
  const abortController = new AbortController();
  const waiting = new Promise(done => { seen.waiting = done; });
  const run = assert.rejects(inBuild(t, { query, abortController, sandboxStarts: async () => {} }), /aborted by user/);
  await waiting;
  abortController.abort(new Error('the person stopped it'));
  await run;
  assert.equal(seen.signal.reason.message, 'the person stopped it');
  assert.equal(await seen.ended, 'SIGTERM');
});

test('outside a private build Claude is started as before', async () => {
  const { seen, query } = standIn(null);
  const { STRATUM_PROTECTED_ROOTS: _roots, ...env } = process.env;
  const result = await runLocalClaudeAgent('the work', { cwd: process.cwd(), env, query, loadRunnerFacts: async () => null,
    sandboxStarts: () => assert.fail('there is nothing to protect') });
  assert.equal(result.text, 'done');
  assert.deepEqual(seen.prompts, ['the work']);
});

test('the real try of the sandbox runs when no stand-in is given', { skip: process.platform !== 'darwin' }, t => {
  // A Mac refuses a sandbox inside a sandbox, so the try fails here. Without the try, the address below keeps Claude from any model.
  const root = project(t), work = fixtureWork(t, root);
  const connector = fileURLToPath(new URL('../lib/local-claude-connector.js', import.meta.url));
  const script = 'const { runLocalClaudeAgent } = await import(' + JSON.stringify(connector) + ');' +
    'await runLocalClaudeAgent("the work", { cwd: process.env.WORK, loadRunnerFacts: async () => null }).then(() => console.log("STARTED"), error => console.log(error.message));';
  const child = spawnSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', process.execPath, '--input-type=module', '-e', script], {
    encoding: 'utf8', timeout: 60000, cwd: work.root,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, WORK: work.root, ANTHROPIC_API_KEY: 'dead',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:1', STRATUM_PROTECTED_ROOTS: JSON.stringify([root]) },
  });
  assert.match(child.stdout, /did not start the sandbox that keeps Claude out of those folders/, child.stderr);
});

test('the record of the runner says it too when nothing kept an agent out', () => {
  const off = { status: 'off', reason: 'devin-allowed-in-user-config' };
  assert.equal(protectionOf({ writeProtection: off }), off);
  assert.equal(protectionOf({ telemetry: { runner: { writeProtection: off } } }), off);
  assert.equal(protectionOf({ telemetry: { runner: {} } }), undefined);
  assert.equal(protectionOf(undefined), undefined);
});
