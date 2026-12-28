/**
 * COMP-V2-GAPS-WAVE-2 (B-DS2): each design message keeps its author and the version of the design it was about, over a
 * restart, and an old message stays without them. Real server and store; the engine is a local stand-in.
 */
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Ajv from 'ajv';
import express from 'express';
import { DesignSessionManager } from '../server/design-session.js';
import { attachDesignRoutes, _getDesignStratumForTest } from '../server/design-routes.js';
import { isolatedGitEnv } from './helpers/git-sandbox.js';
import { pollUntil } from './helpers/poll-until.js';

process.env.NODE_ENV = 'test';
process.env.USER = 'dana';
const schema = JSON.parse(readFileSync(new URL('../contracts/design-session.schema.json', import.meta.url), 'utf8'));
const validate = new Ajv({ strict: false }).compile(schema);
const block = `Which store?\n\`\`\`decision\n${JSON.stringify({ question: 'Which store?', options: [{ id: 'A', title: 'Files' }, { id: 'B', title: 'SQLite' }] })}\n\`\`\``;

let server; let base; let root; let data; let manager; let agent;
const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { env: isolatedGitEnv() });
const post = async (path, body) => { const r = await fetch(`${base}/api/design/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope: 'feature', featureCode: 'RD-4', ...body }) }); return { status: r.status, body: await r.json() }; };
const say = (content, more) => post('message', { type: 'text', content, ...more });
const stored = () => new DesignSessionManager(data).getSession('feature', 'RD-4');

before(async () => {
  const app = express();
  app.use(express.json());
  attachDesignRoutes(app, { getSessionManager: () => manager, getProjectRoot: () => root });
  server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); });
beforeEach(async (t) => {
  root = mkdtempSync(join(tmpdir(), 'design-authors-'));
  data = mkdtempSync(join(tmpdir(), 'design-authors-data-'));
  mkdirSync(join(root, 'docs/features/RD-4'), { recursive: true });
  writeFileSync(join(root, 'docs/features/RD-4/feature.json'), '{"code":"RD-4"}');
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'one');
  manager = new DesignSessionManager(data);
  agent = { answer: async () => ({ text: block }) };
  await _getDesignStratumForTest(root, { factory: () => ({ connect: async () => {}, close: async () => {}, onEvent: () => () => {}, agentRun: (...a) => agent.answer(...a) }) });
});

/** Runs `fn` with the stand-in agent switched on. */
async function withAgent(fn) {
  process.env.NODE_ENV = 'development';
  try { return await fn(); } finally { process.env.NODE_ENV = 'test'; }
}
const until = (check) => pollUntil(check, 'the event');

describe('author and version of design messages', () => {
  test('a design is tied to its feature, the record of it and the project version it started from', async () => {
    const { body } = await post('start');
    const head = git('rev-parse', 'HEAD').toString().trim();
    assert.match(body.session.startedFrom.record, /^[0-9a-f]{64}$/);
    assert.deepEqual(body.session.startedFrom.work, { commit: head, uncommitted: false, plan: null });
    assert.deepEqual(stored().startedFrom, body.session.startedFrom);
    assert.ok(validate(body.session), JSON.stringify(validate.errors));
  });

  test('a person and the agent each sign, with the version the writer had in front of them, also after a restart', async () => {
    await post('start');
    let release;
    agent.answer = (name) => new Promise((r) => { release = () => r({ text: `${block} from ${name}` }); });
    await withAgent(async () => {
      await say('We rate papers');
      await until(() => release);
      const first = release;
      release = null;
      manager.recordDecision('feature', 'RD-4', 'made meanwhile', { id: 'X' });
      first();
      await until(() => stored().messages.length === 2);
    });
    const [person, answer] = stored().messages;
    assert.deepEqual([person.author, person.item, person.about.design], [{ kind: 'person', name: 'dana' }, 'RD-4', 1]);
    assert.deepEqual([answer.author, answer.item, answer.about.design], [{ kind: 'agent', name: 'claude' }, 'RD-4', 1]);
    assert.match(answer.about.work.commit, /^[0-9a-f]{40}$/);
    await post('message', { type: 'card_select', cardId: 'B' });
    await say('and now?', { author: 'someone' });
    const [, , choice, next] = stored().messages;
    assert.equal(choice.about.design, 2, 'the choice answers the question of the version before it');
    assert.deepEqual([next.about.design, next.author.name], [3, 'someone (name not verified)']);
    await post('revise', { decisionIndex: 1 });
    const again = stored().messages.at(-1);
    assert.deepEqual([again.author, again.about.design], [{ kind: 'person', name: 'dana' }, 3]);
    await say('go on');
    assert.equal(stored().messages.at(-1).about.design, 4);
    assert.ok(validate(stored()), JSON.stringify(validate.errors));
  });

  test('a request made on another version or another design is refused and nothing is saved', async () => {
    const id = (await post('start')).body.session.id;
    assert.equal((await say('one', { designId: id, designVersion: 1 })).status, 200);
    await post('message', { type: 'card_select', cardId: 'A', designId: id, designVersion: 1 });
    for (const [path, body] of [['message', { type: 'text', content: 'late' }], ['message', { type: 'card_select', cardId: 'A' }], ['revise', { decisionIndex: 0 }], ['complete', {}]]) {
      for (const seen of [{ designId: id, designVersion: 1 }, { designId: 'another', designVersion: 2 }]) {
        const before = JSON.stringify(stored());
        const refused = await post(path, { ...body, ...seen });
        assert.deepEqual([refused.status, refused.body.code], [409, 'DESIGN_CHANGED'], path);
        assert.match(refused.body.error, /Nothing was saved/);
        assert.equal(JSON.stringify(stored()), before);
      }
    }
    assert.equal((await say('older page')).status, 200);
  });

  test('a message from before stays without author and version', async () => {
    await post('start');
    manager.appendMessage('feature', 'RD-4', { role: 'human', type: 'text', content: 'old' });
    await say('new');
    const [old] = (await (await fetch(`${base}/api/design/session?scope=feature&featureCode=RD-4`)).json()).session.messages;
    assert.ok(!('author' in old) && !('about' in old));
  });
});
