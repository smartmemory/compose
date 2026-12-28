/**
 * A page belongs to its project: its live channel names it, as its requests do. When the computer goes on to another
 * project the page stays connected to its own, is told about the switch, and keeps getting its own records (C6-D-3).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { pollUntil } from './helpers/poll-until.js';

const repo = path.resolve(import.meta.dirname, '..');

async function freePort() {
  const socket = net.createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const { port } = socket.address(); await new Promise((done) => socket.close(done)); return port;
}

async function start(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compose-keeps-project-'));
  const roots = {};
  for (const id of ['level-desk', 'edit-desk']) {
    roots[id] = path.join(dir, id);
    fs.mkdirSync(path.join(roots[id], '.compose/data'), { recursive: true });
    fs.mkdirSync(path.join(roots[id], 'docs/features'), { recursive: true });
    fs.writeFileSync(path.join(roots[id], '.compose/compose.json'), JSON.stringify({ workspaceId: id, capabilities: { stratum: false } }));
  }
  const port = await freePort(), agentPort = await freePort();
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: repo, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HOME: dir, COMPOSE_TARGET: roots['level-desk'], PORT: String(port), COMPOSE_PORT: String(port), AGENT_PORT: String(agentPort), COMPOSE_HOST: '127.0.0.1', COMPOSE_API_TOKEN: 'keep-token' },
  });
  let logs = ''; child.stdout.on('data', (c) => { logs += c; }); child.stderr.on('data', (c) => { logs += c; });
  const sockets = [];
  t.after(async () => {
    for (const s of sockets) s.terminate();
    const ended = once(child, 'exit'); child.kill('SIGTERM'); await ended;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const ask = async (route, { method = 'GET', body, project } = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${route}`, { method, body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'x-compose-token': 'keep-token', ...(project && { 'x-compose-workspace-id': project }) } });
    return { status: r.status, body: await r.json() };
  };
  await pollUntil(async () => { try { return (await ask('/api/health')).status === 200; } catch { if (child.exitCode !== null) throw new Error(logs); } }, 'server startup', { rethrow: () => child.exitCode !== null });
  const page = async (project, channel = 'vision') => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/${channel}${project ? '?workspaceId=' + project : ''}`);
    const seen = []; sockets.push(ws);
    ws.on('message', (data) => seen.push(JSON.parse(data)));
    await once(ws, 'open');
    return { ws, seen, lists: () => seen.filter((m) => m.type === 'hydrate' || m.type === 'visionState') };
  };
  const newItem = (project, title) => ask('/api/vision/items', { method: 'POST', project, body: { type: 'feature', title } });
  return { ask, page, newItem, roots };
}

const has = (page, title) => page.lists().some((m) => m.items.some((i) => i.title === title));

test('a page keeps its project, live, when the computer goes on to another one', { timeout: 120000 }, async (t) => {
  const { ask, page, newItem, roots } = await start(t);
  const phone = await page('level-desk');
  const file = await page('level-desk', 'files');
  const follower = await page(null);

  assert.equal((await ask('/api/project/switch', { method: 'POST', body: { path: roots['edit-desk'] } })).status, 200);
  await pollUntil(() => phone.seen.some((m) => m.type === 'projectSwitched'), 'the page is told about the switch');
  await pollUntil(() => follower.ws.readyState === WebSocket.CLOSED, 'a page that names no project follows the computer');
  assert.equal(phone.ws.readyState, WebSocket.OPEN);
  assert.equal(file.ws.readyState, WebSocket.OPEN);

  assert.equal((await newItem('level-desk', 'Written on the phone')).status, 201);
  assert.equal((await newItem('edit-desk', 'Written on the desk')).status, 201);
  await pollUntil(() => has(phone, 'Written on the phone'), 'the own change arrives');
  fs.writeFileSync(path.join(roots['level-desk'], '.compose/data/active-build.json'), JSON.stringify({ featureCode: 'OWN-1', flowId: 'f', status: 'running' }));
  await pollUntil(() => phone.seen.some((m) => m.type === 'buildState' && m.featureCode === 'OWN-1'), 'a build of the own project arrives');
  fs.writeFileSync(path.join(roots['level-desk'], 'docs/note.md'), 'own words');
  await pollUntil(() => file.seen.some((m) => m.type === 'fileChanged' && m.path === 'docs/note.md'), 'a changed file of the own project arrives');
  assert.ok(!has(phone, 'Written on the desk'));
  for (const m of phone.lists()) assert.equal(m.workspaceId, 'level-desk');

  // The computer comes back: the page is told again and stays.
  assert.equal((await ask('/api/project/switch', { method: 'POST', body: { path: roots['level-desk'] } })).status, 200);
  await pollUntil(() => phone.seen.filter((m) => m.type === 'projectSwitched').length === 2, 'the page is told that the computer is back');
  assert.equal(phone.ws.readyState, WebSocket.OPEN);
});

test('a page that slept through the switch comes back to its own project and to its live changes', { timeout: 120000 }, async (t) => {
  const { ask, page, newItem, roots } = await start(t);
  assert.equal((await ask('/api/project/switch', { method: 'POST', body: { path: roots['edit-desk'] } })).status, 200);
  const phone = await page('level-desk');
  assert.equal((await newItem('level-desk', 'After the sleep')).status, 201);
  await pollUntil(() => has(phone, 'After the sleep'), 'the own change arrives');
  phone.ws.close();
  const again = await page('level-desk');
  assert.equal((await newItem('level-desk', 'After the second sleep')).status, 201);
  await pollUntil(() => has(again, 'After the second sleep'), 'the own change arrives after a second absence');

  // Where the page stands, asked with its own project named.
  const where = (project) => ask('/api/workspace', { project }).then((r) => [r.body.id, r.body.served]);
  assert.deepEqual(await where('level-desk'), ['edit-desk', true]);
  assert.deepEqual(await where('never-opened'), ['edit-desk', false]);
  assert.deepEqual(await where('edit-desk'), ['edit-desk', undefined]);
});
