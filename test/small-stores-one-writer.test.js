/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (the class of C2 to C4): two servers that write the same small file at the same time lose nothing.
 * Real processes, each doing many writes of its own; everything that was reported as written is in the file.
 */
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const WRITERS = ['a', 'b', 'c'];
const EACH = 40;
const server = (name) => new URL(`../server/${name}.js`, import.meta.url).href;
let dir; let data;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'one-writer-')); data = join(dir, '.compose', 'data'); mkdirSync(data, { recursive: true }); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

/** Run `body` in three processes that start together. It gets `me`, `EACH`, `data` and `call(app route handler, req)`. */
async function together(imports, body) {
  const code = `${imports}
    const me = process.argv[1]; const EACH = ${EACH}; const data = ${JSON.stringify(data)};
    const routes = {}; const app = Object.fromEntries(['get', 'post', 'delete'].map((m) => [m, (path, ...h) => { routes[m + ' ' + path] = h.at(-1); }]));
    const call = (route, req) => { const res = { code: 200, status(c) { res.code = c; return res; }, json() { return res; }, set() { return res; } }; routes[route](req, res); if (res.code !== 200) throw new Error('answered ' + res.code); };
    process.stdout.write('ready'); await new Promise((go) => process.stdin.once('data', go));
    ${body}
    process.exit(0);`;
  const children = WRITERS.map((me) => spawn(process.execPath, ['--input-type=module', '-e', code, me], {
    env: { ...process.env, COMPOSE_TARGET: dir }, stdio: ['pipe', 'pipe', 'pipe'],
  }));
  const said = children.map(() => '');
  children.forEach((child, i) => child.stderr.on('data', (d) => { said[i] += d; }));
  const ended = children.map((child) => new Promise((done) => child.once('exit', done)));
  await Promise.all(children.map((child, i) => Promise.race([new Promise((ready) => child.stdout.once('data', ready)), ended[i]])));
  for (const child of children) child.stdin.write('go');
  assert.deepEqual(await Promise.all(ended), WRITERS.map(() => 0), said.join('\n'));
}
const saved = (name) => JSON.parse(readFileSync(join(data, name), 'utf8'));
const all = WRITERS.flatMap((me) => Array.from({ length: EACH }, (_, n) => `${me}${n}`)).sort();

test('finished sessions', async () => {
  await together(`import { persistSession } from ${JSON.stringify(server('session-store'))};`,
    'for (let n = 0; n < EACH; n++) persistSession({ id: me + n }, data + "/sessions.json");');
  assert.deepEqual(saved('sessions.json').map((s) => s.id).sort(), all);
});

test('put-away notices', async () => {
  await together(`import { createNotifyStateStore } from ${JSON.stringify(server('notify-state-routes'))};`,
    'const store = createNotifyStateStore({ file: data + "/notify.json" }); for (let n = 0; n < EACH; n++) store.apply({ key: "ask:" + me + n, action: "ack" });');
  assert.deepEqual(Object.keys(saved('notify.json').entries).sort(), all.map((id) => `ask:${id}`));
});

test('answered notices', async () => {
  await together(`import { createNotifyStateStore } from ${JSON.stringify(server('notify-state-routes'))};`,
    'const store = createNotifyStateStore({ file: data + "/notify.json" }); for (let n = 0; n < EACH; n++) store.answered("ask:" + me + n, { answer: "yes" });');
  assert.deepEqual(Object.keys(saved('notify.json').entries).sort(), all.map((id) => `ask:${id}`));
});

test('places on the map', async () => {
  await together(`import { attachGraphLayoutRoutes } from ${JSON.stringify(server('graph-layout-routes'))};`,
    'attachGraphLayoutRoutes(app); for (let n = 0; n < EACH; n++) call("post /api/graph/layout", { body: { positions: { [me + n]: { x: n, y: n } } } });');
  assert.deepEqual(Object.keys(saved('graph-layout.json').positions).sort(), all);
});

test('talks about workflows: clearing one brings no other back', async () => {
  const name = (id) => `${id}.stratum.yaml`;
  writeFileSync(join(data, 'pipeline-chat-sessions.json'), JSON.stringify(Object.fromEntries([...all, 'kept'].map((id) => [name(id), { messages: [] }]))));
  await together(`import { attachPipelineChatRoutes } from ${JSON.stringify(server('pipeline-chat-routes'))};`,
    'attachPipelineChatRoutes(app, { getDataDir: () => data, getProjectRoot: () => data }); for (let n = 0; n < EACH; n++) call("delete /api/pipeline/chat", { query: { file: me + n + ".stratum.yaml" } });');
  assert.deepEqual(Object.keys(saved('pipeline-chat-sessions.json')), [name('kept')]);
});
