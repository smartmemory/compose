/**
 * COMP-V2-GAPS-WAVE-2 (B-DS4): numbered events of a design. A reader that comes back gets what it missed, once, nothing of
 * another design, and is told to read the design again when that is not possible. Real server; the engine is a stand-in.
 */
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Ajv from 'ajv';
import express from 'express';
import { DesignSessionManager } from '../server/design-session.js';
import { attachDesignRoutes, _getDesignStratumForTest } from '../server/design-routes.js';

process.env.NODE_ENV = 'test';
const schema = JSON.parse(readFileSync(new URL('../contracts/design-stream.schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv({ strict: false });
const validate = ajv.compile(schema);
const validStream = ajv.compile({ definitions: schema.definitions, $ref: '#/definitions/stream' });

let server; let base; let root; let data; let manager; let agent;
const readers = new Set();
const url = (path, code) => `${base}/api/design/${path}?scope=feature&featureCode=${code}`;
const post = async (path, code, body) => (await fetch(`${base}/api/design/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope: 'feature', featureCode: code, ...body }) })).json();
const say = (code, content) => post('message', code, { type: 'text', content });
const page = async (code) => (await fetch(url('session', code))).json();
const until = async (check, what = 'did not happen') => { for (let i = 0; i < 200; i++) { if (check()) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail(what); };

/** A connected reader: `events` as they come in, `last` the id a browser would send when it comes back. */
async function listen(code, { after: query, header } = {}) {
  const reader = { events: [], last: null, open: false };
  const request = get(url('stream', code) + (query ? `&after=${query}` : ''), { headers: header ? { 'Last-Event-ID': header } : {} }, (res) => {
    let rest = '';
    res.on('data', (chunk) => {
      rest += chunk;
      const blocks = rest.split('\n\n');
      rest = blocks.pop();
      for (const block of blocks) {
        const field = (name) => block.split('\n').find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2);
        reader.open = true;
        if (field('id')) reader.last = field('id');
        if (field('event')) reader.events.push({ id: field('id'), event: field('event'), data: JSON.parse(field('data')) });
      }
    });
    res.on('error', () => {});
  });
  request.on('error', () => {});
  reader.close = () => { request.destroy(); readers.delete(reader); };
  readers.add(reader);
  await until(() => reader.open, 'the stream says at once where it stands');
  return reader;
}
const texts = (reader) => reader.events.map((e) => (e.event === 'ack' ? e.data.message.content : e.event));
const number = (id) => Number(id.split('.')[1]);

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
  for (const reader of readers) reader.close();
  process.env.NODE_ENV = 'test';
  root = mkdtempSync(join(tmpdir(), 'design-stream-'));
  data = mkdtempSync(join(tmpdir(), 'design-stream-data-'));
  for (const code of ['RD-4', 'RD-5']) {
    mkdirSync(join(root, 'docs/features', code), { recursive: true });
    writeFileSync(join(root, 'docs/features', code, 'feature.json'), JSON.stringify({ code }));
  }
  manager = new DesignSessionManager(data);
  agent = {};
  const client = {
    connect: async () => {}, close: async () => {},
    onEvent: (_c, _s, fn) => { agent.write = (text) => fn({ schema_version: '0.2.6', kind: 'agent_relay', metadata: { role: 'assistant', text } }); return () => {}; },
    agentRun: () => new Promise((resolve, reject) => { agent.finish = () => resolve({ text: '' }); agent.fail = reject; }),
  };
  await _getDesignStratumForTest(root, { factory: () => client });
  await post('start', 'RD-4');
  await post('start', 'RD-5');
});

describe('numbered events of a design', () => {
  test('a reader that comes back gets what it missed, once, also what happened with nobody connected', async () => {
    const first = await listen('RD-4');
    await say('RD-4', 'one');
    await until(() => first.events.length === 1);
    first.close();
    await say('RD-4', 'two');
    await say('RD-5', 'of another design');
    await say('RD-4', 'three');
    const back = await listen('RD-4', { header: first.last });
    await say('RD-4', 'four');
    await until(() => back.events.length >= 3);
    assert.deepEqual(texts(back), ['two', 'three', 'four']);
    assert.deepEqual(back.events.map((e) => number(e.id)), [2, 3, 4]);
    const again = await listen('RD-4', { after: back.last });
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(again.events, [], 'nothing comes twice');
    for (const event of [...first.events, ...back.events]) assert.ok(validate(event), JSON.stringify(validate.errors));
  });

  test('the saved design says where its stream stands, so a page that loads it misses nothing and gets nothing twice', async () => {
    await say('RD-4', 'one');
    const { session, stream } = await page('RD-4');
    assert.ok(validStream(stream), JSON.stringify(validStream.errors));
    await say('RD-4', 'two');
    const reader = await listen('RD-4', { after: stream.cursor });
    assert.equal(session.messages.length, 1);
    await until(() => reader.events.length === 1);
    assert.deepEqual(texts(reader), ['two']);
  });

  test('nothing of another design comes in, also with its number', async () => {
    const other = await listen('RD-5');
    await say('RD-5', 'five');
    await until(() => other.events.length === 1);
    await say('RD-4', 'four');
    const mixed = await listen('RD-4', { header: other.last });
    await until(() => mixed.events.length === 1);
    assert.deepEqual([mixed.events[0].event, mixed.events[0].data], ['reload', { reason: 'missed' }]);
    await say('RD-4', 'next');
    await until(() => mixed.events.length === 2);
    assert.deepEqual(texts(mixed), ['reload', 'next']);
    assert.deepEqual(texts(other), ['five']);
  });

  test('when more was missed than is kept, the reader is told to read the design again and gets no part of it', async () => {
    process.env.NODE_ENV = 'development';
    const { stream } = await page('RD-4');
    await say('RD-4', 'write a lot');
    await until(() => agent.write);
    for (let i = 0; i < 2100; i++) agent.write('x');
    const late = await listen('RD-4', { after: stream.cursor });
    await until(() => late.events.length);
    assert.deepEqual(texts(late), ['reload']);
    const now = await page('RD-4');
    assert.equal(now.stream.reply.content.length, 2100, 'the answer that is being written comes with the design');
    assert.equal(now.stream.working, true);
    assert.equal(late.last, now.stream.cursor);
    agent.finish();
    await until(() => late.events.some((e) => e.event === 'done'));
    const { session, stream: after } = await page('RD-4');
    assert.deepEqual([session.messages.length, after.working, after.reply], [2, false, null]);
  });

  test('a new design in the same place has a stream of its own, and an answer to the one before does not get into it', async () => {
    process.env.NODE_ENV = 'development';
    const reader = await listen('RD-4');
    await say('RD-4', 'old question');
    await until(() => agent.finish);
    agent.write('old ');
    manager.completeSession('feature', 'RD-4');
    await post('start', 'RD-4');
    await until(() => reader.events.some((e) => e.event === 'reload'));
    assert.deepEqual(reader.events.at(-1).data, { reason: 'new-design' });
    const count = reader.events.length;
    agent.write('answer');
    agent.finish();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(reader.events.length, count);
    const { session, stream } = await page('RD-4');
    assert.deepEqual([session.messages.length, stream.reply, number(stream.cursor)], [0, null, 0]);
    const back = await listen('RD-4', { header: reader.events[0].id });
    await until(() => back.events.length);
    assert.deepEqual(texts(back), ['reload']);
  });

  test('completing a design reaches the other pages that show it', async () => {
    const reader = await listen('RD-4');
    await post('complete', 'RD-4');
    await until(() => reader.events.length);
    assert.deepEqual(texts(reader), ['complete']);
    assert.ok(validate(reader.events[0]), JSON.stringify(validate.errors));
  });
});
