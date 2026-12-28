/**
 * C5-A14-3: a wave plan names a step's document `units/<ID>/brief.md`. That folder stands beside the lane lists, not in the
 * open project, so the document route finds it as the unit record does. Everything else outside the project stays refused.
 *
 * Run: node --test --test-timeout=90000 test/unit-paper-by-path.test.js
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { createAuthStore } from '../server/auth-store.js';
import { createAuthGate } from '../server/auth-middleware.js';
import { FileWatcherServer } from '../server/file-watcher.js';

let dir; let root; let units; const servers = [];
const put = (base, name, text) => {
  fs.mkdirSync(path.dirname(path.join(base, name)), { recursive: true });
  fs.writeFileSync(path.join(base, name), text);
};

async function serve(gate) {
  const app = express();
  if (gate) app.use(gate);
  const server = http.createServer(app);
  const watcher = new FileWatcherServer({ projectRoot: root, unitsDir: units });
  watcher.attach(server, app, { watch: false });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  servers.push({ server, watcher });
  return async (name, headers = {}) => {
    const answer = await fetch('http://127.0.0.1:' + server.address().port + '/api/file?path=' + encodeURIComponent(name), { headers });
    return { status: answer.status, body: await answer.json() };
  };
}

before(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'unit-paper-')));
  root = path.join(dir, 'project');
  units = path.join(dir, 'ops', 'units');
  put(root, 'docs/a.md', 'a');
  put(root, 'units/U-OWN/brief.md', 'the brief of the project');
  put(units, 'U-OWN/brief.md', 'another brief');
  put(units, 'DK-NOTE-1/brief.md', '# Note one\n');
  put(units, 'DK-NOTE-1/run.log', 'log');
  put(units, 'DK-NOTE-1/deep/brief.md', 'deep');
  put(units, 'BIG-1/report.md', 'x'.repeat(1024 * 1024 + 1));
  put(units, 'cofounder-terms/brief.md', 'private');
  put(dir, 'ops/brief.md', 'beside the units');
  put(dir, 'secret.md', 'secret');
  fs.mkdirSync(path.join(units, 'LINK-1'));
  fs.symlinkSync(path.join(dir, 'secret.md'), path.join(units, 'LINK-1', 'brief.md'));
});
after(async () => {
  for (const { server, watcher } of servers) { watcher.close(); await new Promise((done) => { server.close(done); server.closeAllConnections(); }); }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the brief of a wave step opens by the path the plan writes, with its version', async () => {
  const read = await serve();
  const { status, body } = await read('units/DK-NOTE-1/brief.md');
  assert.equal(status, 200);
  assert.equal(body.path, 'units/DK-NOTE-1/brief.md');
  assert.equal(body.content, '# Note one\n');
  assert.match(body.version, /^[a-f0-9]{64}$/);
  assert.equal(body.followed, false);
});

test('a file of the project under that name comes first', async () => {
  assert.equal((await (await serve())('units/U-OWN/brief.md')).body.content, 'the brief of the project');
});

test('everything else outside the project stays refused', async () => {
  const read = await serve();
  for (const [name, status] of [
    ['../ops/units/DK-NOTE-1/brief.md', 403], [path.join(units, 'DK-NOTE-1/brief.md'), 403], ['units/../../secret.md', 403],
    ['units/../brief.md', 404], ['units/DK-NOTE-1/run.log', 404], ['units/DK-NOTE-1/deep/brief.md', 404], ['units/NOT-THERE-1/brief.md', 404],
    ['units/LINK-1/brief.md', 403], ['units/cofounder-terms/brief.md', 403],
  ]) {
    const answer = await read(name);
    assert.equal(answer.status, status, name);
    assert.equal(answer.body.content, undefined, name);
  }
});

test('a paper too long for the reader is refused as too long, never cut without a word', async () => {
  assert.equal((await (await serve())('units/BIG-1/report.md')).status, 413);
});

test('a phone does not get it: the unit record is not on a phone either', async () => {
  const pairing = path.join(dir, 'pairing');
  fs.mkdirSync(pairing);
  const store = createAuthStore(pairing);
  const phone = store.consumePairingCode(store.createPairingCode().code, { name: 'phone', user_agent: 'test' }).access_token;
  const read = await serve(createAuthGate({ store, allowlist: [], streamPaths: [] }));
  const headers = { authorization: 'Bearer ' + phone };
  assert.equal((await read('docs/a.md', headers)).status, 200);
  assert.equal((await read('units/DK-NOTE-1/brief.md', headers)).status, 404);
});
