/**
 * Loaded before the real server (`node --import`), for test/write-authority.test.js. Writes the list of every mounted route to
 * COMPOSE_TEST_ROUTES once the server listens, and puts the routes of COMPOSE_TEST_OPEN_AGAIN back on the open list.
 */
import { appendFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';

const express = createRequire(import.meta.url)('express');
const { OPEN } = await import('../../server/write-authority.js');
if (process.env.COMPOSE_TEST_OPEN_AGAIN) OPEN.push(new RegExp(process.env.COMPOSE_TEST_OPEN_AGAIN));

// The network is not reached: a request there is written down like a program that was started.
const { fetch } = globalThis;
globalThis.fetch = (to, ...more) => {
  const { hostname, origin } = new URL(to?.url ?? to);
  if (['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) return fetch(to, ...more);
  appendFileSync(process.env.COMPOSE_TEST_STARTED, 'network ' + origin + '\n');
  return Promise.reject(new TypeError('no network in a test'));
};

const made = new Set(); // every router, also the ones behind a function (the routes of a project are behind workspaces.handle)
const { Router } = express;
express.Router = Object.assign(function (...args) { const router = Router(...args); made.add(router); return router; }, Router);
Object.setPrototypeOf(express.Router, Router);
// Express keeps only a pattern of the path a middleware is mounted at.
const { use } = Router;
Router.use = function (path, ...more) {
  const before = this.stack.length;
  const back = use.call(this, path, ...more);
  for (const layer of this.stack.slice(before)) layer.mountedAt = typeof path === 'function' ? '' : path;
  return back;
};

function walk(router, at, list) {
  for (const { route, handle, mountedAt } of router.stack) {
    if (route) for (const path of [route.path].flat()) for (const method of Object.keys(route.methods)) list.push(method.toUpperCase() + ' ' + at + path);
    else for (const path of [mountedAt].flat()) {
      if (handle.stack) walk(handle, at + (path === '/' ? '' : path), list);
      else list.push('USE ' + at + (path || '/'));
    }
  }
  return list;
}

const { createServer } = http;
http.createServer = (app, ...more) => {
  const server = createServer(app, ...more);
  if (app?._router || app?.lazyrouter) server.once('listening', () => {
    const inside = new Set([...made].flatMap((router) => router.stack.map((layer) => layer.handle)));
    const behindFunctions = [...made].filter((router) => !inside.has(router));
    const list = [app._router, ...behindFunctions].flatMap((router) => walk(router, '', []));
    writeFileSync(process.env.COMPOSE_TEST_ROUTES, JSON.stringify(list));
  });
  return server;
};
