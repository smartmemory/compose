/** B-HY: every live message says its place in the stream, and a page that missed one can ask for the present state. */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { VisionStore } from '../server/vision-store.js';
import { VisionServer } from '../server/vision-server.js';

let dir; let server; let store;

/** A client of the live connection that keeps what it was sent. */
const client = () => {
  const got = [];
  return { got, readyState: 1, send: text => got.push(JSON.parse(text)) };
};

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'live-order-'));
  mkdirSync(join(dir, 'data'));
  store = new VisionStore(join(dir, 'data'));
  server = new VisionServer(store);
});
after(() => { server._coalescingBuffer.stop(); rmSync(dir, { recursive: true, force: true }); });

describe('the live messages', () => {
  test('each one has the next number of the same run, and the message of the caller is left alone', () => {
    const one = client(); server.clients.add(one);
    const said = { type: 'agentSpawned', agentId: 'a' };
    server.broadcastMessage(said);
    server.broadcastMessage({ type: 'agentComplete', agentId: 'a' });
    server.clients.delete(one);
    const [first, second] = one.got.map(m => m.stream);
    assert.ok(first.run);
    assert.equal(second.run, first.run);
    assert.equal(second.seq, first.seq + 1);
    assert.deepEqual(said, { type: 'agentSpawned', agentId: 'a' });
  });

  test('the first state says where the stream stands, without using up a number', () => {
    const one = client(); server.clients.add(one);
    server.getVisionSnapshot(one);
    server.broadcastState();
    server.clients.delete(one);
    const [hydrate, state] = one.got;
    assert.equal(hydrate.type, 'hydrate');
    assert.equal(state.stream.seq, hydrate.stream.seq + 1);
    assert.deepEqual(hydrate.revision, store.revision);
  });

  test('a state sent after a change has a higher revision than the one before', () => {
    const one = client(); server.clients.add(one);
    server.broadcastState();
    store.createItem({ type: 'task', title: 'a later thing' });
    server.broadcastState();
    server.clients.delete(one);
    assert.equal(one.got[1].revision.run, one.got[0].revision.run);
    assert.ok(one.got[1].revision.number > one.got[0].revision.number);
  });

  test('a phone gets the same numbers', () => {
    const phone = client(); server.clients.add(phone); server.phones.add(phone);
    server.broadcastState();
    server.clients.delete(phone);
    assert.ok(phone.got[0].stream.run);
    assert.ok(phone.got[0].revision.run);
  });

  test('a page that missed something asks and gets the present state, the others get nothing', () => {
    const one = client(); const other = client();
    server.clients.add(one); server.clients.add(other);
    server.onClientMessage(one, JSON.stringify({ type: 'catchUp' }));
    server.clients.delete(one); server.clients.delete(other);
    assert.equal(one.got[0]?.type, 'hydrate');
    assert.equal(other.got.length, 0);
  });
});
