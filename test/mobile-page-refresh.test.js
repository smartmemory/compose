import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../public/m-sw.js', import.meta.url), 'utf8');
const ORIGIN = 'http://127.0.0.1:4001';

/** Runs the phone's service worker with a cache in memory and a network the test controls. */
function phone() {
  const stores = new Map();
  const handlers = {};
  const keyOf = (req) => new URL(typeof req === 'string' ? req : req.url, ORIGIN).href;
  const reloaded = [];
  const windows = ['/m/agents', '/#day'].map((path) => ({ url: ORIGIN + path, navigate: async (url) => { reloaded.push(url); } }));
  const net = { answer: () => { throw new Error('offline'); } };
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      put: async (req, res) => { store.set(keyOf(req), res); },
      addAll: async (list) => { for (const path of list) store.set(keyOf(path), net.answer(path)); },
    };
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    match: async (req) => {
      for (const store of stores.values()) if (store.has(keyOf(req))) return store.get(keyOf(req)).clone();
      return undefined;
    },
  };
  const self = {
    location: { origin: ORIGIN }, skipWaiting() {},
    clients: { claim: async () => {}, matchAll: async () => windows },
    addEventListener: (name, handler) => { handlers[name] = handler; },
  };
  const fetch = async (req) => net.answer(new URL(req.url).pathname);
  vm.runInNewContext(SOURCE, { self, caches, fetch, Response, URL, Promise });
  const lifecycle = async (name) => { let done; handlers[name]({ waitUntil: (p) => { done = p; } }); await done; };
  const ask = async (path, mode) => {
    let answer;
    handlers.fetch({ request: { method: 'GET', url: ORIGIN + path, mode }, respondWith: (p) => { answer = p; } });
    const body = await (await answer).text();
    await new Promise((resolve) => setImmediate(resolve));
    return body;
  };
  return { net, stores, lifecycle, ask, reloaded };
}

const page = (text) => {
  const res = new Response(text, { status: 200 });
  Object.defineProperty(res, 'type', { value: 'basic' });
  return res;
};

test('after an update of Compose the phone opens the new page, not the saved one', async () => {
  const { net, lifecycle, ask } = phone();
  net.answer = () => page('old page');
  await lifecycle('install');
  assert.equal(await ask('/m', 'navigate'), 'old page');
  assert.equal(await ask('/m/builds', 'navigate'), 'old page');
  net.answer = () => page('new page');
  assert.equal(await ask('/m', 'navigate'), 'new page');
  assert.equal(await ask('/m/builds', 'navigate'), 'new page');
});

test('with the computer out of reach the phone still opens the last page it saw', async () => {
  const { net, lifecycle, ask } = phone();
  net.answer = () => page('page');
  await lifecycle('install');
  net.answer = () => page('last page');
  await ask('/m/builds', 'navigate');
  net.answer = () => { throw new Error('offline'); };
  assert.equal(await ask('/m/agents', 'navigate'), 'last page');
});

test('pages an older Compose saved are dropped, files with a fixed content stay saved', async () => {
  const { net, stores, lifecycle, ask } = phone();
  stores.set('compose-mobile-v1', new Map([[ORIGIN + '/m', page('years old')]]));
  net.answer = (path) => page('from the computer ' + path);
  await lifecycle('install');
  await lifecycle('activate');
  assert.equal(stores.has('compose-mobile-v1'), false);
  await ask('/assets/a-1.js', 'no-cors');
  net.answer = () => { throw new Error('offline'); };
  assert.equal(await ask('/assets/a-1.js', 'no-cors'), 'from the computer /assets/a-1.js');
});

test('icons and the manifest follow an update, and stay available out of reach', async () => {
  const { net, lifecycle, ask } = phone();
  net.answer = (path) => page('old ' + path);
  await lifecycle('install');
  for (const path of ['/icon-192.png', '/manifest.webmanifest', '/favicon.svg']) {
    net.answer = () => page('old ' + path);
    assert.equal(await ask(path, 'no-cors'), 'old ' + path);
    net.answer = () => page('new ' + path);
    assert.equal(await ask(path, 'no-cors'), 'new ' + path);
    net.answer = () => { throw new Error('offline'); };
    assert.equal(await ask(path, 'no-cors'), 'new ' + path);
  }
});

test('a window that shows the page an older Compose saved is loaded again, once', async () => {
  const first = phone();
  first.net.answer = () => page('page');
  first.stores.set('compose-mobile-v1', new Map([[ORIGIN + '/m', page('old page')]]));
  await first.lifecycle('install');
  await first.lifecycle('activate');
  assert.deepEqual(first.reloaded, [ORIGIN + '/m/agents', ORIGIN + '/']);

  const next = phone();
  next.net.answer = () => page('page');
  await next.lifecycle('install');
  await next.lifecycle('activate');
  assert.deepEqual(next.reloaded, [], 'an open page is left alone when nothing old was saved');
});
