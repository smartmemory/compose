/**
 * What the file routes, the list, the watcher, the canvas and the gate document give out: a file counts by where it
 * really leads. Pairing files and Compose's data folder are given out nowhere.
 *
 * Run: node --test --test-timeout=90000 test/project-files.test.js
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { FileWatcherServer } from '../server/file-watcher.js';
import { attachVisionRoutes } from '../server/vision-routes.js';

const SECRET = 'text-that-must-stay-private';
let dir; let root; let watcher; let server; let base; let sent; let gates;

const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const inRoot = name => path.join(root, name);

async function send(method, route, body) {
  const response = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) };
}
const read = name => send('GET', '/api/file?path=' + encodeURIComponent(name));
const save = (name, content = 'new text') => send('PUT', '/api/file', { path: name, content });
const canvas = name => send('POST', '/api/canvas/open', { path: name });

beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'project-files-')));
  root = path.join(dir, 'project');
  put(inRoot('docs/note.md'), 'note');
  put(inRoot('.compose/data/remote-auth.json'), SECRET);
  put(inRoot('.compose/data/other.md'), SECRET);
  put(path.join(dir, 'outside/secret.md'), SECRET);
  gates = new Map(); sent = [];
  const app = express();
  app.use(express.json());
  server = http.createServer(app);
  watcher = new FileWatcherServer({ projectRoot: root });
  watcher.broadcast = message => sent.push(message);
  watcher.attach(server, app, { watch: false });
  const store = { getGateById: id => gates.get(id) ?? null, findPendingGate: () => null, getAllGates: () => [...gates.values()], addGate: g => gates.set(g.id, g), createGate: g => gates.set(g.id, g), items: new Map() };
  attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: root });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  base = 'http://127.0.0.1:' + server.address().port;
});

afterEach(async () => {
  watcher.close();
  await new Promise(done => { server.close(done); server.closeAllConnections(); });
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('private files of Compose', () => {
  const caseBlind = () => fs.existsSync(inRoot('.COMPOSE'));

  function names() {
    fs.symlinkSync('../.compose/data', inRoot('docs/folder'));
    fs.symlinkSync('../.compose/data/remote-auth.json', inRoot('docs/plain.md'));
    fs.symlinkSync('../.compose', inRoot('docs/settings'));
    fs.symlinkSync('plain.md', inRoot('docs/twice.md'));
    fs.linkSync(inRoot('.compose/data/remote-auth.json'), inRoot('docs/hard.md'));
    return ['.compose/data/remote-auth.json', './docs/../.compose//data/remote-auth.json', '.compose/data/other.md',
      'docs/folder/remote-auth.json', 'docs/plain.md', 'docs/settings/data/remote-auth.json', 'docs/twice.md', 'docs/hard.md',
      ...(caseBlind() ? ['.COMPOSE/Data/Remote-Auth.JSON', '.compose/data/OTHER.md'] : [])];
  }

  test('are not read, saved or opened under any name', async () => {
    for (const name of names()) {
      for (const [what, answer] of [['read', await read(name)], ['save', await save(name)], ['canvas', await canvas(name)]]) {
        assert.equal(answer.status, 403, what + ' ' + name);
        assert.ok(!answer.text.includes(SECRET), what + ' ' + name);
      }
    }
    assert.equal((await save('.compose/data/made-here.md')).status, 403);
    assert.equal(fs.existsSync(inRoot('.compose/data/made-here.md')), false);
    assert.equal(fs.readFileSync(inRoot('.compose/data/remote-auth.json'), 'utf8'), SECRET);
    assert.deepEqual(sent, []);
  });

  test('stay private when a page opens the settings folder itself as a project', async () => {
    watcher.projectRoot = inRoot('.compose/data');
    assert.equal((await read('remote-auth.json')).status, 403);
    assert.equal((await read('other.md')).status, 403);
  });

  test('are not in the list, not even under the name of a link', async () => {
    names();
    fs.symlinkSync('note.md', inRoot('docs/same.md'));
    const { files } = (await send('GET', '/api/files')).body;
    assert.deepEqual(files.sort(), ['docs/note.md', 'docs/same.md']);
  });
});

describe('links', () => {
  test('that stay in the project work for reading, saving and the canvas', async () => {
    fs.symlinkSync('note.md', inRoot('docs/alias.md'));
    fs.symlinkSync('docs', inRoot('handbook'));
    for (const name of ['docs/alias.md', 'handbook/note.md']) {
      assert.equal((await save(name, 'through ' + name)).status, 200, name);
      assert.equal((await read(name)).body.content, 'through ' + name);
      assert.equal((await canvas(name)).status, 200);
    }
    assert.ok(fs.lstatSync(inRoot('docs/alias.md')).isSymbolicLink(), 'the link is still a link');
    assert.equal((await save('handbook/fresh.md', 'fresh')).status, 200);
    assert.equal(fs.readFileSync(inRoot('docs/fresh.md'), 'utf8'), 'fresh');
  });

  test('that lead out of the project are refused, and nothing is made behind a link that leads nowhere', async () => {
    fs.symlinkSync(path.join(dir, 'outside'), inRoot('docs/out'));
    fs.symlinkSync(path.join(dir, 'outside/secret.md'), inRoot('docs/out.md'));
    fs.symlinkSync(path.join(dir, 'outside/none.md'), inRoot('docs/none.md'));
    for (const name of ['docs/out/secret.md', 'docs/out.md', 'docs/none.md', 'docs/out/new.md', '../outside/secret.md']) {
      assert.equal((await read(name)).status, 403, name);
      assert.equal((await save(name)).status, 403, name);
    }
    assert.deepEqual(fs.readdirSync(path.join(dir, 'outside')), ['secret.md']);
    assert.equal(fs.readFileSync(path.join(dir, 'outside/secret.md'), 'utf8'), SECRET);
  });

  test('put in the place of a folder between the check and the reading are noticed', async t => {
    fs.mkdirSync(inRoot('docs/sub'));
    put(inRoot('docs/sub/secret.md'), 'mine');
    const open = fs.openSync;
    t.mock.method(fs, 'openSync', (file, ...rest) => {
      if (String(file).endsWith('secret.md') && !fs.lstatSync(inRoot('docs/sub')).isSymbolicLink()) {
        fs.renameSync(inRoot('docs/sub'), inRoot('docs/away'));
        fs.symlinkSync(path.join(dir, 'outside'), inRoot('docs/sub'));
      }
      return open(file, ...rest);
    });
    for (const answer of [await read('docs/sub/secret.md'), await save('docs/sub/secret.md')]) {
      assert.equal(answer.status, 403);
      assert.ok(!answer.text.includes(SECRET));
    }
    assert.equal(fs.readFileSync(path.join(dir, 'outside/secret.md'), 'utf8'), SECRET);
  });
});

test('a file or folder that is not there gets an honest answer', async () => {
  assert.equal((await read('docs/none.md')).status, 404);
  assert.equal((await read('nowhere/none.md')).status, 404);
  const saved = await save('nowhere/none.md');
  assert.deepEqual([saved.status, saved.body.error], [404, 'The folder of this file does not exist.']);
});

describe('the document of a gate', () => {
  const gate = async artifact => {
    const { body } = await send('POST', '/api/vision/gates', { flowId: 'f', stepId: artifact, artifact });
    return body.artifactSnapshot ?? gates.get(body.id)?.artifactSnapshot ?? null;
  };
  test('shows a project document, also through a link that stays in the project', async () => {
    fs.symlinkSync('note.md', inRoot('docs/alias.md'));
    assert.equal(await gate('docs/note.md'), 'note');
    assert.equal(await gate('docs/alias.md'), 'note');
  });
  test('shows no text from outside and none of the private files', async () => {
    fs.symlinkSync(path.join(dir, 'outside/secret.md'), inRoot('docs/out.md'));
    fs.symlinkSync(path.join(dir, 'outside'), inRoot('docs/out'));
    fs.symlinkSync('../.compose/data/other.md', inRoot('docs/data.md'));
    for (const name of ['docs/out.md', 'docs/out/secret.md', 'docs/data.md']) assert.equal(await gate(name), null, name);
  });
});

describe('the text the watcher sends to open pages', () => {
  function handFed(t, config) {
    if (config) put(inRoot('.compose/compose.json'), JSON.stringify(config));
    const watches = [];
    t.mock.method(fs, 'watch', (folder, _options, listener) => { watches.push({ folder, listener }); return { on() {}, close() {} }; });
    watcher.startWatching();
    return file => { for (const { folder, listener } of watches) {
      const name = path.relative(folder, file);
      if (!name.startsWith('..')) listener('change', name);
    } };
  }
  const texts = () => sent.filter(m => m.type === 'fileChanged').map(m => [m.path, m.content]);

  test('goes through the same check as the file route', async t => {
    fs.symlinkSync(path.join(dir, 'outside/secret.md'), inRoot('docs/out.md'));
    fs.symlinkSync('../.compose/data/remote-auth.json', inRoot('docs/pair.md'));
    fs.symlinkSync('note.md', inRoot('docs/alias.md'));
    const changed = handFed(t);
    for (const name of ['docs/out.md', 'docs/pair.md', 'docs/alias.md', 'docs/note.md']) changed(inRoot(name));
    watcher.flushPending();
    assert.deepEqual(texts(), [['docs/alias.md', 'note'], ['docs/note.md', 'note']]);
  });

  test('a build record that is a link sends nothing of the file behind it', async t => {
    put(inRoot('.compose/data/remote-auth.json'), JSON.stringify({ secret: SECRET, devices: [] }));
    const states = [];
    watcher.onBuildStateChanged = state => states.push(state);
    const changed = handFed(t);
    fs.symlinkSync('remote-auth.json', inRoot('.compose/data/active-build.json'));
    changed(inRoot('.compose/data/active-build.json'));
    assert.deepEqual(states, [null]);
  });
});

describe('a file that is read again when it changes', () => {
  test('the answer says whether an open window follows it', async () => {
    put(inRoot('README.md'), 'read me');
    put(inRoot('docs/features/A-1/plan.md'), 'plan');
    put(inRoot('docs/page.html'), '<p>page</p>');
    assert.equal((await read('docs/note.md')).body.followed, true);
    assert.equal((await read('docs/features/A-1/plan.md')).body.followed, true);
    assert.equal((await read('README.md')).body.followed, false);
    assert.equal((await read('docs/page.html')).body.followed, false);
  });
});
