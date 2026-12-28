/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (C1, C2, C3): what is saved of a design is what was asked for, whole, and nothing of another one is lost.
 * Real routes and files; the engine is a stand-in that answers when the test lets it.
 */
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { DesignSessionManager } from '../server/design-session.js';
import { attachDesignRoutes, closeDesignStratum, _getDesignStratumForTest } from '../server/design-routes.js';
import { pollUntil } from './helpers/poll-until.js';

const savedEnv = { NODE_ENV: process.env.NODE_ENV, COMPOSE_DESIGN_DISPATCH: process.env.COMPOSE_DESIGN_DISPATCH };
const human = (content) => ({ role: 'human', type: 'text', content });
const onDisk = (dir) => JSON.parse(readFileSync(join(dir, 'design-sessions.json'), 'utf8'));

let server; let base; let root; let data; let manager;
const post = async (path, body = {}) => {
  const res = await fetch(`${base}/api/design/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope: 'product', ...body }) });
  return { status: res.status, body: await res.json() };
};

before(async () => {
  const app = express();
  app.use(express.json());
  attachDesignRoutes(app, { getSessionManager: () => manager, getProjectRoot: () => root });
  server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); });
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'design-one-'));
  data = mkdtempSync(join(tmpdir(), 'design-one-data-'));
  manager = new DesignSessionManager(data);
  process.env.NODE_ENV = 'test';
});
afterEach(async () => {
  await closeDesignStratum();
  for (const [key, value] of Object.entries(savedEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  chmodSync(data, 0o700);
  for (const dir of [root, data]) rmSync(dir, { recursive: true, force: true });
});

describe('C1: a completion ends the design it was asked for, or is refused', () => {
  /** Documents that are being written, each finished by the test. */
  async function engine() {
    const writing = [];
    await _getDesignStratumForTest(root, { factory: () => ({
      connect: async () => {}, close: async () => {}, onEvent: () => () => {}, agentRun: async () => ({ text: '' }),
      runAgentText: () => new Promise((resolve) => writing.push(resolve)),
    }) });
    return writing;
  }
  /** Asks for a completion with a real engine call and waits until its document is being written. */
  async function complete(writing) {
    const before = writing.length;
    delete process.env.NODE_ENV; process.env.COMPOSE_DESIGN_DISPATCH = '1';
    const answer = post('complete');
    await pollUntil(() => writing.length > before, 'the document is being written');
    process.env.NODE_ENV = 'test'; // messages of the test itself start no agent
    return { answer };
  }

  test('a second completion that is late does not close the design that was started meanwhile', async () => {
    const writing = await engine();
    await post('start');
    const first = await complete(writing);
    const late = await complete(writing);
    writing[0]('# Design A');
    assert.equal((await first.answer).status, 200);
    const b = (await post('start')).body.session;
    writing[1]('# Design A, written twice');
    const { status, body } = await late.answer;
    assert.equal(status, 409, JSON.stringify(body));
    assert.equal(body.code, 'DESIGN_CHANGED');
    const now = manager.getSession('product');
    assert.equal(now.id, b.id);
    assert.equal(now.status, 'active', 'B is still open');
    assert.equal(now.document, undefined);
    assert.match(readFileSync(join(root, 'docs/design.md'), 'utf8'), /^# Design A\n\n\*Design of the product, complete [^\n]+\n\n$/, 'the document of A stays as it was completed');
  });

  test('a message saved while the document is written is not left out of it without a word', async () => {
    const writing = await engine();
    await post('start');
    const asked = await complete(writing);
    assert.equal((await post('message', { type: 'text', content: 'one more thing' })).status, 200);
    writing[0]('# Without the last message');
    const { status, body } = await asked.answer;
    assert.equal(status, 409, JSON.stringify(body));
    assert.match(body.error, /not completed/);
    assert.equal(manager.getSession('product').status, 'active');
    assert.equal(manager.getSession('product').messages.at(-1).content, 'one more thing');
    assert.equal(existsSync(join(root, 'docs/design.md')), false);
  });

  test('a design that is complete is not completed again', async () => {
    await post('start');
    assert.equal((await post('complete', { draftDoc: '# One' })).status, 200);
    assert.equal((await post('complete', { draftDoc: '# Two' })).status, 409);
    assert.equal(manager.getSession('product').document, '# One');
  });
});

describe('C2: a design action is saved whole or not at all', () => {
  /** The disk takes one more save and then no other. */
  function oneSaveOnly() {
    let saved = manager._saved;
    Object.defineProperty(manager, '_saved', { configurable: true, get: () => saved, set: (next) => { saved = next; chmodSync(data, 0o500); } });
  }

  test('a chosen card: the decision and its message', { skip: process.getuid?.() === 0 }, async () => {
    manager.startSession('product');
    oneSaveOnly();
    await post('message', { type: 'card_select', cardId: 'A', comment: 'shorter' });
    const { product } = onDisk(data);
    assert.equal(product.decisions.length, product.messages.length, 'a decision without its message');
  });

  test('a decision taken back: the mark and the question asked again', { skip: process.getuid?.() === 0 }, async () => {
    manager.startSession('product');
    manager.recordDecision('product', null, 'Which way?', { id: 'A' });
    oneSaveOnly();
    await post('revise', { decisionIndex: 0 });
    const { product } = onDisk(data);
    assert.equal(product.decisions[0].superseded, product.messages.length === 1, 'taken back without the question');
  });
});

describe('C3: two writers of one file', () => {
  test('neither removes what the other saved', () => {
    const a = new DesignSessionManager(data);
    const b = new DesignSessionManager(data);
    a.startSession('product');
    a.appendMessage('product', null, human('from A'));
    b.startSession('feature', 'RD-4');
    a.appendMessage('product', null, human('A again'));
    const saved = onDisk(data);
    assert.deepEqual(saved.product?.messages.map((m) => m.content), ['from A', 'A again']);
    assert.ok(saved.features['RD-4'], 'the design of B');
    assert.equal(b.getSession('product').messages.length, 2, 'B shows what is saved');
  });

  test('a design another writer started is not taken for the one before', () => {
    const a = new DesignSessionManager(data);
    a.startSession('product');
    a.completeSession('product', null, '# A');
    const b = new DesignSessionManager(data);
    a.startSession('product');
    a.appendMessage('product', null, human('of the new design'));
    assert.throws(() => b.startSession('product'), /already active/);
    assert.equal(onDisk(data).product.messages.length, 1);
    assert.equal(onDisk(data).earlier.length, 1);
  });
});
