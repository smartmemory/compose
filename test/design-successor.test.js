/**
 * design-successor.test.js: a changed decision is tied to the one that follows it (COMP-V2-GAPS-WAVE-3, A05-N13 and B-DV2).
 * Goes through the real routes with the design file on the disk.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

process.env.NODE_ENV = 'test';
const express = (await import('express')).default;
const { DesignSessionManager } = await import('../server/design-session.js');
const { attachDesignRoutes } = await import('../server/design-routes.js');

const QUESTION = 'Which columns should the export have?';
const block = (question, options) => '```decision\n' + JSON.stringify({ question, options }) + '\n```';
const COLUMNS = [{ id: 'A', title: 'All four columns' }, { id: 'B', title: 'Id and amount' }, { id: 'C', title: 'Id, region, status' }];

let http; let url; let designs; let dir; let root;
before(async () => {
  root = mkdtempSync(join(tmpdir(), 'design-successor-root-'));
  const app = express();
  app.use(express.json());
  attachDesignRoutes(app, { getSessionManager: () => designs, getProjectRoot: () => root });
  http = createServer(app);
  await new Promise((done) => http.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${http.address().port}`;
});
after(async () => { http.closeAllConnections?.(); await new Promise((done) => http.close(done)); rmSync(root, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), 'design-successor-'));
  designs = new DesignSessionManager(dir);
  designs.startSession('product');
});

async function post(path, body) {
  const res = await fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close' }, body: JSON.stringify({ scope: 'product', ...body }) });
  return { status: res.status, body: await res.json() };
}
/** The agent asks; answers the place of its message. */
const ask = (question = QUESTION, options = COLUMNS) => designs.appendMessage('product', null, { role: 'assistant', type: 'text', content: block(question, options) }).messages.length - 1;
const pick = async (cardId, messageIndex, comment = null) => {
  const { status, body } = await post('/api/design/message', { type: 'card_select', cardId, comment, messageIndex });
  assert.equal(status, 200);
  return body.session.decisions;
};
const change = async (decisionIndex) => {
  const { status, body } = await post('/api/design/revise', { decisionIndex });
  assert.equal(status, 200);
  return body.session.decisions;
};

describe('a changed decision', () => {
  test('stays with its reason, is replaced, and names the one that follows', async () => {
    await pick('A', ask(), 'all of it is needed');
    let decisions = await change(0);
    assert.equal(decisions[0].superseded, true);
    assert.equal(decisions[0].replacedBy, undefined, 'there is no successor yet');
    decisions = await pick('B', ask());
    assert.equal(decisions[0].replacedBy, 1);
    assert.equal(decisions[0].comment, 'all of it is needed');
    assert.equal(decisions[0].selectedOption.title, 'All four columns');
    assert.equal(decisions[1].superseded, false);
    assert.equal(decisions[1].replacedBy, undefined);
  });

  test('keeps the link after a restart, and a second change makes a chain', async () => {
    await pick('A', ask()); await change(0);
    await pick('B', ask()); await change(1);
    designs.destroy();
    designs = new DesignSessionManager(dir);
    const decisions = await pick('C', ask());
    assert.deepEqual(decisions.map((d) => d.replacedBy), [1, 2, undefined]);
  });

  test('is tied when another option of the old question is picked', async () => {
    const asked = ask();
    await pick('A', asked); await change(0);
    assert.equal((await pick('C', asked))[0].replacedBy, 1);
  });

  test('is tied when the agent asks at once in other words', async () => {
    await pick('A', ask()); await change(0);
    assert.equal((await pick('B', ask('What goes into the export now?')))[0].replacedBy, 1);
  });

  test('is changed only once: a second request keeps the link', async () => {
    await pick('A', ask()); await change(0); await pick('B', ask());
    assert.equal((await change(0))[0].replacedBy, 1);
    assert.equal((await pick('C', ask()))[0].replacedBy, 1);
  });
});

describe('no successor is made up', () => {
  test('an answer to another question after more talk is not tied', async () => {
    await pick('A', ask()); await change(0);
    await post('/api/design/message', { type: 'text', content: 'First something else: the file format.' });
    assert.equal((await pick('A', ask('Which file format?', [{ id: 'A', title: 'CSV' }])))[0].replacedBy, undefined);
    assert.equal((await pick('B', ask()))[0].replacedBy, 2, 'the answer to the same question still is');
  });

  test('with two open changes only the same question tells which one is meant', async () => {
    await pick('A', ask()); await pick('A', ask('Which file format?', [{ id: 'A', title: 'CSV' }, { id: 'B', title: 'JSON' }]));
    await change(0); await change(1);
    let decisions = await pick('X', ask('And now?', [{ id: 'X', title: 'Something' }]));
    assert.deepEqual(decisions.map((d) => d.replacedBy), [undefined, undefined, undefined]);
    decisions = await pick('B', ask('which file  format?', [{ id: 'B', title: 'JSON' }]));
    assert.deepEqual(decisions.map((d) => d.replacedBy), [undefined, 3, undefined, undefined]);
  });

  test('an old design whose decision was changed before stays without a link', async () => {
    await pick('A', ask());
    designs._change('product', null, (session) => { session.decisions[0].superseded = true; });
    assert.equal((await pick('B', ask()))[0].replacedBy, undefined);
  });

  test('answers whose question is not known are not taken for the same question', async () => {
    const first = designs.appendMessage('product', null, { role: 'assistant', type: 'text', content: 'no card here' }).messages.length - 1;
    await pick('A', first); await change(0);
    assert.equal((await pick('B', first))[0].replacedBy, undefined);
  });

  test('a decision that does not exist cannot be changed', async () => {
    await pick('A', ask());
    assert.equal((await post('/api/design/revise', { decisionIndex: 7 })).status, 400);
  });
});
