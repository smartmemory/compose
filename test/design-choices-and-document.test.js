/**
 * COMP-V2-ACCEPTANCE-FIXES-1, third round: a choice belongs to its own question (A05-N12), a completed document and its record
 * say which design they are and at which version (A05-N13), and a refused start says that a design is open (A05-N15).
 * Real routes and files; the engine is a stand-in.
 */
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { DesignSessionManager } from '../server/design-session.js';
import { attachDesignRoutes, closeDesignStratum, _getDesignStratumForTest } from '../server/design-routes.js';
import { pollUntil } from './helpers/poll-until.js';

const savedEnv = { NODE_ENV: process.env.NODE_ENV, COMPOSE_DESIGN_DISPATCH: process.env.COMPOSE_DESIGN_DISPATCH };
const block = (question, ids) => '```decision\n' + JSON.stringify({ question, options: ids.map((id) => ({ id, title: `${question} ${id}` })) }) + '\n```';
const TWO = `First:\n${block('Which store?', ['A', 'B'])}\nThen:\n${block('Which format?', ['A', 'B', 'C'])}`;

let server; let base; let root; let data; let manager; let prompts;
const post = async (path, body = {}) => {
  const res = await fetch(`${base}/api/design/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope: 'product', ...body }) });
  return { status: res.status, body: await res.json() };
};
const ask = (content) => manager.appendMessage('product', null, { role: 'assistant', type: 'text', content }).messages.length - 1;
const pick = (cardId, more) => post('message', { type: 'card_select', cardId, ...more });

before(async () => {
  const app = express();
  app.use(express.json());
  attachDesignRoutes(app, { getSessionManager: () => manager, getProjectRoot: () => root });
  server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); });
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'design-choice-'));
  data = mkdtempSync(join(tmpdir(), 'design-choice-data-'));
  manager = new DesignSessionManager(data);
  manager.startSession('product');
  prompts = [];
  process.env.NODE_ENV = 'test';
  await _getDesignStratumForTest(root, { factory: () => ({
    connect: async () => {}, close: async () => {}, onEvent: () => () => {},
    agentRun: async (_, prompt) => { prompts.push(prompt); return { text: 'Good.' }; },
    runAgentText: async (_, prompt) => { prompts.push(prompt); return '# Our plan\n\nWe sell bikes.'; },
  }) });
});
afterEach(async () => {
  await closeDesignStratum();
  for (const [key, value] of Object.entries(savedEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  for (const dir of [root, data]) rmSync(dir, { recursive: true, force: true });
});
const withEngine = () => { delete process.env.NODE_ENV; process.env.COMPOSE_DESIGN_DISPATCH = '1'; };

describe('N12: a message that asks two questions', () => {
  test('each answer is kept on its own question, and the message and the agent know which', async () => {
    const messageIndex = ask(TWO);
    const second = (await pick('B', { messageIndex, questionIndex: 1 })).body.session;
    assert.deepEqual([second.decisions[0].question, second.decisions[0].selectedOption.title], ['Which format?', 'Which format? B']);
    assert.equal(second.messages.at(-1).content.question, 'Which format?');
    const first = (await pick('A', { messageIndex, questionIndex: 0 })).body.session;
    assert.deepEqual(first.decisions.map((d) => d.question), ['Which format?', 'Which store?']);
    withEngine();
    assert.equal((await post('message', { type: 'text', content: 'go on' })).status, 200);
    await pollUntil(() => prompts.length > 0, 'the agent is asked');
    assert.match(prompts[0], /"B" for the question "Which format\?"/);
    await pollUntil(() => manager.getSession('product').messages.at(-1).content === 'Good.', 'the answer is saved');
  });

  test('without the question: the only one with that card, else nothing is saved', async () => {
    const messageIndex = ask(TWO);
    assert.equal((await pick('C', { messageIndex })).body.session.decisions[0].question, 'Which format?');
    for (const more of [{ messageIndex }, {}, { messageIndex, questionIndex: 2 }]) {
      const { status, body } = await pick('A', more);
      assert.equal(status, 400, JSON.stringify(body));
      assert.match(body.error, /Nothing was saved\. Load the page again/);
    }
    assert.equal(manager.getSession('product').decisions.length, 1);
  });

  test('is not taken for the changed question asked again in other words', async () => {
    await pick('A', { messageIndex: ask(block('Which colour?', ['A'])) });
    await post('revise', { decisionIndex: 0 });
    const { decisions } = (await pick('A', { messageIndex: ask(TWO), questionIndex: 1 })).body.session;
    assert.equal(decisions[0].replacedBy, undefined);
    assert.equal(decisions[1].question, 'Which format?');
  });
});

describe('N13: a completed design says what it is', () => {
  test('the file, the stored text and the record name the design and its version', async () => {
    await pick('A', { messageIndex: ask(block('Which store?', ['A'])) });
    withEngine();
    const { status, body } = await post('complete', { draftDoc: '# Mine' });
    assert.equal(status, 200, JSON.stringify(body));
    const file = readFileSync(join(root, 'docs/design.md'), 'utf8');
    assert.match(file, /^# Our plan\n\n\*Design of the product, complete since \d{4}-\d\d-\d\d, design version 2, project .+\.\*\n\nWe sell bikes\.$/);
    assert.equal(body.session.document, file);
    assert.equal(body.session.completedFrom.design, 2);
    assert.deepEqual(manager.getSession('product').completedFrom, body.session.completedFrom);
  });

  test('without a written file the text stays as typed and the record has the version', async () => {
    const { session } = (await post('complete', { draftDoc: '# Mine' })).body;
    assert.deepEqual([session.document, session.documentFile, session.completedFrom?.design], ['# Mine', null, 1]);
  });
});

test('N15: a start while a design is open says so, with a mark the page can act on', async () => {
  const { status, body } = await post('start');
  assert.deepEqual([status, body.code], [409, 'DESIGN_ACTIVE']);
  assert.match(body.error, /^A design of the product is already active\. Open it/);
});
