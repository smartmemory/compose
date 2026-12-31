// tree-wide: starts the server and asks every route it has
/** Who may change something through the API of this computer: the person's page or key, or a program that may write their files. */
import './helpers/git-env-scrub.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { ownHeaders } from '../lib/own-server.js';
import { PROOF_HEADER, proofFolder } from '../lib/write-proof.js';
import { limited } from '../lib/build-work/limits.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { announcePorts, configuredPorts, ownPorts, runningFolder } from '../lib/own-ports.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { attachDesktopAccess } from '../server/desktop-access.js';
import { attachGraphLayoutRoutes } from '../server/graph-layout-routes.js';
import { withProjectContext } from '../server/project-root.js';
import { createWriteAuthority, keepDigest, OPEN } from '../server/write-authority.js';
import { fixtureWork, project, put } from './helpers/build-work.js';
import { resolveStratumUiDir } from '../lib/stratum-ui-link.js';
import { CLOSED_AGAIN, IN_FRONT, MOUNTS, NOT_REACHED, OPEN_WRITES, PAGES, QUEUE_READS, READ_CHANGES, READ_PATHS } from './helpers/every-route.js';
import { CODE, everyRouteServer } from './helpers/every-route-server.js';

const compose = fileURLToPath(new URL('..', import.meta.url));
const KEY = 'the-person';

// A home of its own: the proofs of another program that runs meanwhile lie in the same folder.
process.env.HOME = realpathSync(mkdtempSync(join(tmpdir(), 'write-authority-home-')));
after(() => rmSync(process.env.HOME, { recursive: true, force: true }));

async function listen(t, handler) {
  const server = createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return server.address().port;
}

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  return port;
}

/** The real server on a project of its own, with an agent server that only counts who reached it. */
async function running(t) {
  const root = project(t);
  put(root, '.compose/compose.json', '{"version":1}\n');
  const reached = [];
  const agentPort = await listen(t, (req, res) => { reached.push(req.method + ' ' + req.url); res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); });
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.js'], { cwd: compose, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, COMPOSE_TARGET: root, PORT: String(port), COMPOSE_PORT: String(port), AGENT_PORT: String(agentPort), COMPOSE_HOST: '127.0.0.1', COMPOSE_API_TOKEN: KEY, COMPOSE_REMOTE_AUTH: '' } });
  let said = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', chunk => { said += chunk; });
  t.after(async () => { if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); } });
  const base = 'http://127.0.0.1:' + port;
  for (let left = 200; ; left--) {
    if (await fetch(base + '/api/health').then(res => res.ok, () => false)) break;
    if (!left || child.exitCode !== null) throw new Error('The server did not start: ' + said.slice(-2000));
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const ask = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body && { body: JSON.stringify(body) }) });
    return { status: res.status, text: await res.text() };
  };
  return { root, port, agentPort, base, ask, reached, pid: child.pid };
}

const macOnly = { skip: process.platform !== 'darwin' && 'The limits of a Mac' };
/** Node code that runs as a command of the build `work`. */
const command = work => script => new Promise(resolve => {
  const [program, args] = limited(work, [process.execPath, '--input-type=module', '-e', script], 'probe');
  execFile(program, args, { cwd: work.root }, (error, out, err) => resolve({ ok: !error, text: out + err }));
});

const DECISIONS = [
  ['POST', '/api/agent/proxy/session', { prompt: 'work in the project itself' }], ['POST', '/api/agent/proxy/message', { prompt: 'go on' }], ['POST', '/api/agent/proxy/interrupt', {}],
  ['POST', '/api/agent/session', { prompt: 'x' }], ['POST', '/api/agent/spawn', { prompt: 'x' }],
  ['POST', '/api/vision/gates/any/resolve', { outcome: 'approve' }], ['PATCH', '/api/vision/items/any', { status: 'complete' }], ['POST', '/api/vision/items', { title: 'x', type: 'feature' }],
  ['POST', '/api/stratum-ui/gates/run/step/approve', {}], ['POST', '/api/stratum-ui/specs/mine', { yaml: 'x' }], ['POST', '/api/stratum/gates/flow/step/approve', {}],
  ['PATCH', '/api/settings', { ui: { theme: 'dark' } }], ['POST', '/api/settings/reset', {}], ['PUT', '/api/settings/draft', { changes: {} }], ['POST', '/api/settings/draft/apply', {}],
  ['POST', '/api/pipeline/draft/approve', {}], ['POST', '/api/pipeline/save', {}], ['POST', '/api/pipeline/chat', { message: 'x' }],
  ['POST', '/api/design/start', {}], ['POST', '/api/design/message', { message: 'x' }], ['PUT', '/api/lifecycle/budget/ceiling', { usd: 100 }],
  ['PUT', '/api/file', { path: 'other', content: 'written over the server' }], ['POST', '/api/project/switch', { path: '/' }], ['POST', '/api/maya/message', { text: 'x' }],
  ['POST', '/api/build/start', { featureCode: 'X-1' }], ['POST', '/api/build/work/any/integrate', { approve: true }], ['POST', '/api/build/work/any/discard', { confirm: true }], ['POST', '/api/build/work/any/stop-waiting', {}],
  ['POST', '/api/settings/devin', { on: true }], ['PATCH', '/API/settings', { ui: { theme: 'dark' } }], ['POST', '/api/a-route-of-tomorrow', {}],
];

test('a caller that only reaches this computer decides, starts and writes nothing', async t => {
  const { root, ask, reached } = await running(t);
  const before = JSON.parse((await ask('GET', '/api/settings')).text);
  for (const [method, path, body] of DECISIONS) {
    assert.equal((await ask(method, path, body)).status, 401, method + ' ' + path);
    assert.equal((await ask(method, path, body, { 'x-compose-token': 'a guess' })).status, 401, method + ' ' + path + ' with a wrong key');
    // The page's own mark is no key: anybody can send it.
    assert.equal((await ask(method, path, body, { 'x-compose-desktop': '1' })).status, 401, method + ' ' + path + ' as the page');
  }
  assert.deepEqual(reached, []);
  assert.equal(readFileSync(join(root, 'other'), 'utf8'), 'also tracked\n');
  assert.deepEqual(JSON.parse((await ask('GET', '/api/settings')).text), before);

  // The person's key opens them, and what only shows or asks stays open to everybody here.
  assert.equal((await ask('POST', '/api/agent/proxy/session', { prompt: 'x' }, { 'x-compose-token': KEY })).status, 200);
  assert.deepEqual(reached, ['POST /api/agent/session']);
  assert.equal((await ask('PATCH', '/api/settings', { ui: { theme: 'dark' } }, { 'x-compose-token': KEY })).status, 200);
  assert.equal((await ask('POST', '/api/session/start', {})).status, 401);
  assert.notEqual((await ask('POST', '/api/canvas/open', { path: 'other' })).status, 401);
});

const pathOf = (route, names = {}) => route.slice(route.indexOf(' ') + 1).replace(/:[a-z]\w*/gi, CODE).replace(/\{(\w+)\}/g, (_, name) => names[name]);
const filled = (body, names) => body && JSON.parse(JSON.stringify(body).replace(/\{(\w+)\}/g, (_, name) => names[name]));

for (const withCadence of [false, true]) test(`every mounted route, ${withCadence ? 'with' : 'without'} Cadence: without authority nothing is written, started or decided`, async t => {
  const server = await everyRouteServer(t, { withProposal: true, withCadence });
  const routes = [...new Set(server.routes)].filter(route => !route.startsWith('USE '));
  const reads = routes.filter(route => route.startsWith('GET '));
  const writes = routes.filter(route => !route.startsWith('GET '));
  // The walk found the routes behind functions too, and nothing is there that nobody has looked at.
  assert.ok(reads.length > 100 && writes.length > 100, `${reads.length} reads and ${writes.length} writes`);
  for (const route of ['design/start', 'design/message', 'design/complete', 'design/review', 'design/revise', 'pipeline/chat', 'pipeline/chat/cancel']) assert.ok(writes.includes('POST /api/' + route), route);
  assert.ok(writes.includes('DELETE /api/pipeline/chat'));
  const mounted = server.routes.filter(route => route.startsWith('USE '));
  assert.equal(mounted.filter(route => route === 'USE /').length, IN_FRONT, 'something new stands in front of every route: look what it does, then change IN_FRONT');
  assert.deepEqual([...new Set(mounted)].filter(route => route !== 'USE /' && !MOUNTS[route]), [], 'mounted for a whole path and not in MOUNTS');
  // The Stratum page is a part of its own. Only where it is not installed, its saved pipelines have no route.
  const absent = resolveStratumUiDir() ? [] : ['GET /api/stratum-ui/specs/:name'];
  for (const route of absent) assert.ok(!routes.includes(route), route + ' without the part it belongs to');
  for (const table of [OPEN_WRITES, CLOSED_AGAIN, PAGES, READ_CHANGES, READ_PATHS, NOT_REACHED]) assert.deepEqual(Object.keys(table).filter(route => !routes.includes(route) && !absent.includes(route)), [], 'in a table and not mounted');
  for (const open of OPEN) assert.ok(Object.keys(OPEN_WRITES).some(route => open.test(pathOf(route))), `${open} is open and not in OPEN_WRITES`);

  const wrong = [];
  let queueReads = 0;
  const look = (route, { status, text, changed }, wanted, allowed) => {
    if (QUEUE_READS.includes(route)) {
      queueReads += changed.filter(what => what === server.queueRead).length;
      changed = changed.filter(what => what !== server.queueRead);
    }
    if (!wanted(status)) wrong.push(`${route} answered ${status}: ${text.slice(0, 120)}`);
    wrong.push(...changed.filter(what => !allowed?.test(what)).map(what => route + ' ' + what));
  };
  for (const route of writes.filter(route => !OPEN_WRITES[route])) {
    const { body = {}, times = 1 } = CLOSED_AGAIN[route] ?? {};
    for (let n = 0; n < times; n++) look(route, await server.ask(route.split(' ')[0], pathOf(route), body), status => status === 401);
  }
  for (const [route, { path, body, status, changes }] of Object.entries(OPEN_WRITES)) {
    const answer = await server.ask(route.split(' ')[0], path ?? pathOf(route), filled(body, server.names));
    look(route, answer, got => got === status, changes);
    if (route.endsWith('/pair/complete')) server.names.refresh = JSON.parse(answer.text).refresh_token;
  }
  for (const route of reads) {
    const answer = await server.ask('GET', PAGES[route] ?? pathOf(READ_PATHS[route] ? ' ' + READ_PATHS[route] : route, server.names));
    look(route, answer, status => PAGES[route] || (status < 300) !== Boolean(NOT_REACHED[route]), READ_CHANGES[route]?.[0]);
  }
  for (const request of Object.values(MOUNTS).flat()) {
    const [method, path] = request.split(' ');
    look(request, await server.ask(method, path, method === 'POST' ? {} : undefined), status => method === 'GET' || status === 401);
  }
  wrong.push(...(await server.changes(2000)).map(what => 'afterwards ' + what)); // what one of them left running
  assert.deepEqual(wrong, []);
  assert.equal(queueReads > 0, withCadence, `${queueReads} reads of the owner's queue`); // or the exception above is never tried
  t.diagnostic(`${reads.length} reads, ${Object.keys(NOT_REACHED).length} of them without an answer to look at, and ${writes.length} writes, ${Object.keys(OPEN_WRITES).length} of them open`);
});

test('the same look sees what each closed route would do if it were open again', async t => {
  for (const [route, { body, times = 1, does }] of Object.entries(CLOSED_AGAIN)) await t.test(route, async t => {
    const server = await everyRouteServer(t, { openAgain: `^${pathOf(route)}$` });
    const found = [];
    for (let n = 0; n < times; n++) {
      const { status, text, changed } = await server.ask('POST', pathOf(route), body);
      assert.equal(status, 200, text);
      found.push(...changed);
    }
    // What a request leaves running starts when the machine gets to it, so this waits for the thing itself.
    for (const until = Date.now() + 30_000; !found.some(what => does.test(what)) && Date.now() < until;) found.push(...await server.changes(500));
    assert.ok(found.some(what => does.test(what)), found.join('\n') || 'nothing');
    t.diagnostic(`${route} open again: ${found.find(what => does.test(what)).slice(0, 110)}`);
  });
});

/** The headers a browser sends with every write of a page on `base`. */
const pageHeaders = base => ({ host: new URL(base).host, origin: base, 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'empty', 'x-compose-desktop': '1' });

test('the map is saved by the page of this computer and by a paired device, and by nobody else', async t => {
  const positions = { [CODE]: { x: 3, y: 4 } };
  const saved = async (base, headers) => (await (await fetch(base + '/api/graph/layout', { headers })).json()).positions[CODE];

  // This computer's own browser. Whose browser it is, the system says: `own` stands in for that answer (desktop-access.test.js).
  const root = project(t);
  let own = false;
  const app = express();
  attachDesktopAccess(app, { remote: false, packaged: true, owner: async () => own });
  app.use(express.json({ verify: keepDigest }), createWriteAuthority(), (_req, _res, next) => withProjectContext({ targetRoot: root, dataDir: join(root, '.compose/data') }, next));
  attachGraphLayoutRoutes(app);
  const base = 'http://127.0.0.1:' + await listen(t, app);
  const asPage = () => new Promise((resolve, reject) => {
    const sent = request(base + '/api/graph/layout', { method: 'POST', agent: false, headers: { ...pageHeaders(base), 'content-type': 'application/json' } }, res => { res.resume(); resolve(res.statusCode); });
    sent.on('error', reject).end(JSON.stringify({ positions }));
  });
  assert.ok([401, 503].includes(await asPage()));
  assert.equal(await saved(base), undefined);
  own = true;
  assert.equal(await asPage(), 200);
  assert.deepEqual(await saved(base), positions[CODE]);

  // A paired device.
  const { ask } = await running(t);
  const { code } = JSON.parse((await ask('POST', '/api/auth/pair/init', {}, { 'x-compose-token': KEY })).text);
  const paired = JSON.parse((await ask('POST', '/api/auth/pair/complete', { code, device_name: 'made up' })).text);
  assert.equal((await ask('POST', '/api/graph/layout', { positions })).status, 401);
  const device = { authorization: 'Bearer ' + paired.access_token };
  assert.equal((await ask('POST', '/api/graph/layout', { positions }, device)).status, 200);
  assert.deepEqual(JSON.parse((await ask('GET', '/api/graph/layout', undefined, device)).text).positions[CODE], positions[CODE]);
});

test('a program without the key shows that it may write the person\'s files, for one request and once', async t => {
  const { root, port, base, ask } = await running(t);
  const dark = { ui: { theme: 'dark' } };
  const proof = (method, path, body) => ownHeaders(base + path, { method, body: JSON.stringify(body), project: root });
  const first = proof('PATCH', '/api/settings', dark);
  assert.deepEqual(Object.keys(first), [PROOF_HEADER]);
  assert.equal((await ask('PATCH', '/api/settings', dark, first)).status, 200);
  assert.equal((await ask('PATCH', '/api/settings', dark, first)).status, 401, 'a second time');
  for (const [method, path, body] of [['PATCH', '/api/settings', { ui: { theme: 'light' } }], ['PATCH', '/api/settings?x=1', dark], ['POST', '/api/settings/reset', dark]])
    assert.equal((await ask(method, path, body, proof('PATCH', '/api/settings', dark))).status, 401, 'for another request: ' + path);
  assert.equal((await ask('PATCH', '/api/settings', dark, { [PROOF_HEADER]: '../../builds' })).status, 401);
  assert.deepEqual(readdirSync(proofFolder()), []);
  // It opens no decision that asks for the key itself.
  assert.equal((await ask('POST', '/api/settings/devin', { on: true }, proof('POST', '/api/settings/devin', { on: true }))).status, 401);

  // The build's own notes to the server, and the command a person types in a terminal.
  const code = 'PROOF-1';
  const writer = new VisionWriter(join(root, '.compose/data'), { port });
  assert.ok((await writer._fetch('/api/vision/items', { method: 'POST', body: JSON.stringify({ title: code, type: 'feature' }) })).id);
  const { COMPOSE_API_TOKEN: _key, ...env } = process.env;
  const typed = await new Promise(resolve => execFile(process.execPath, [join(compose, 'bin/compose.js'), 'gate', 'resolve', 'no-such-gate', '--approve'],
    { cwd: root, env: { ...env, COMPOSE_URL: base, COMPOSE_PORT: String(port) } }, (error, out, err) => resolve(out + err)));
  assert.doesNotMatch(typed, /asks for its key/);
  assert.match(typed, /no-such-gate|not found/i);
});

test('a proof counts at one server and for one project, and for a body that was really compared', async t => {
  const a = await running(t);
  const b = await running(t);
  const dark = { ui: { theme: 'dark' } };
  const at = (server, project, method, path, body, more) => ownHeaders(server.base + path, { method, body: body === undefined ? undefined : JSON.stringify(body), project, ...more });
  const theme = async server => JSON.parse((await server.ask('GET', '/api/settings')).text).ui.theme;
  const before = await theme(b);

  // Made for the other server, or for the other project at this one.
  for (const headers of [at(a, a.root, 'PATCH', '/api/settings', dark), at(a, b.root, 'PATCH', '/api/settings', dark), at(b, a.root, 'PATCH', '/api/settings', dark)]) {
    const answer = await b.ask('PATCH', '/api/settings', dark, headers);
    assert.equal(answer.status, 409, answer.text);
    assert.match(answer.text, /another project or another running Compose/);
  }
  assert.equal(await theme(b), before);

  // The project that counts is the one the request will use, also when the server has another one open meanwhile.
  assert.equal((await b.ask('POST', '/api/project/switch', { path: a.root }, { 'x-compose-token': KEY })).status, 200);
  assert.equal((await b.ask('PATCH', '/api/settings', dark, at(b, b.root, 'PATCH', '/api/settings', dark))).status, 409);
  assert.equal(await theme(b), before);
  assert.equal((await b.ask('PATCH', '/api/settings', dark, at(b, a.root, 'PATCH', '/api/settings', dark))).status, 200);
  const id = deriveId({ root: b.root }).id;
  assert.equal((await b.ask('PATCH', '/api/settings', dark, { ...at(b, a.root, 'PATCH', '/api/settings', dark), 'x-compose-workspace-id': id })).status, 409);
  assert.equal((await b.ask('PATCH', '/api/settings', dark, { ...at(b, b.root, 'PATCH', '/api/settings', dark), 'x-compose-workspace-id': 'not-served' })).status, 400);

  // Nobody has read these bodies when the question is asked: a route that reads its own, and one that is no JSON.
  const gate = '/api/stratum-ui/gates/run/step/approve';
  assert.equal((await a.ask('POST', gate, { note: 'x' }, at(a, a.root, 'POST', gate))).status, 401);
  assert.equal((await a.ask('POST', gate, { note: 'x' }, at(a, a.root, 'POST', gate, { note: 'x' }))).status, 401);
  assert.equal((await a.ask('PATCH', '/api/settings', dark, { ...at(a, a.root, 'PATCH', '/api/settings'), 'content-type': 'text/plain' })).status, 401);
  // A program that does not say its project proves nothing.
  assert.deepEqual(at(a, undefined, 'PATCH', '/api/settings', dark), {});
});

test('a command of a build cannot make such a proof, and cannot move the folders that it may not write', macOnly, async t => {
  const { root, base, pid } = await running(t);
  rmSync(join(runningFolder(), pid + '.json')); // as if the way to its port were open
  const work = fixtureWork(t, root);
  const inside = command(work);
  const url = JSON.stringify(base + '/api/file');
  const lib = JSON.stringify(join(compose, 'lib/own-server.js'));
  const wrote = await inside(`import { ownHeaders } from ${lib}; const body = JSON.stringify({ path: 'other', content: 'theirs' });
    const res = await fetch(${url}, { method: 'PUT', body, headers: { 'content-type': 'application/json', ...ownHeaders(${url}, { method: 'PUT', body, project: ${JSON.stringify(root)} }) } }); console.log('answer', res.status);`);
  assert.match(wrote.text, /answer 401/);
  assert.match(wrote.text, /may not write ~\/\.compose/);
  const move = folder => inside(`import { renameSync } from 'node:fs'; renameSync(${JSON.stringify(folder)}, ${JSON.stringify(folder + '-away')});`);
  for (const folder of [proofFolder(), runningFolder(), join(homedir(), '.compose'), dirname(root), root]) {
    const moved = await move(folder);
    assert.equal(moved.ok, false, folder);
    assert.match(moved.text, /EPERM/, folder);
    assert.ok(existsSync(folder));
  }
  assert.equal((await inside("import { writeFileSync } from 'node:fs'; writeFileSync('own', 'fine');")).ok, true);
  assert.equal(readFileSync(join(root, 'other'), 'utf8'), 'also tracked\n');
});

test('a command of a build gets no connection to the running Compose, and one to every other port', macOnly, async t => {
  const { root, port, agentPort } = await running(t);
  const work = fixtureWork(t, root);
  const other = await listen(t, (req, res) => res.end('own test server'));
  const inside = command(work);
  const reach = (host, to) => inside(`import { connect } from 'node:net';
    const socket = connect(${to}, ${JSON.stringify(host)}).on('connect', () => { console.log('connected'); socket.destroy(); }).on('error', error => console.log(error.code));`);
  for (const to of [port, agentPort]) for (const host of ['127.0.0.1', '::1', 'localhost'])
    assert.match((await reach(host, to)).text, /EPERM/, host + ' ' + to);
  assert.match((await reach('127.0.0.1', other)).text, /^connected/);
  assert.match((await inside(`import { createServer } from 'node:http'; const own = createServer((q, r) => r.end('mine')).listen(0, '127.0.0.1', async () => {
    console.log(await (await fetch('http://127.0.0.1:' + own.address().port)).text()); own.close(); });`)).text, /^mine/);
  assert.equal((await inside("import { execFileSync } from 'node:child_process'; execFileSync('git', ['status', '--short']);")).ok, true);
});

test('the secret of the paired devices cannot be read by a command of a build', macOnly, async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  put(root, '.compose/data/remote-auth.json', '{"secret":"made up"}');
  const inside = command(work);
  const file = join(root, '.compose/data/remote-auth.json');
  const got = await inside(`import { readFileSync } from 'node:fs'; console.log(readFileSync(${JSON.stringify(file)}, 'utf8'));`);
  assert.equal(got.ok, false);
  assert.doesNotMatch(got.text, /made up/);
  assert.equal((await inside(`import { readFileSync } from 'node:fs'; readFileSync(${JSON.stringify(join(root, 'other'))});`)).ok, true);
});

test('the ports are the ones a server says it uses, and go with it', async t => {
  const file = name => join(runningFolder(), name);
  t.after(() => rmSync(file(process.pid + '.json'), { force: true }));
  announcePorts([19991, 19992]);
  assert.ok([19991, 19992].every(port => ownPorts().includes(port)));
  const { port, agentPort, pid } = await running(t);
  assert.ok([port, agentPort].every(one => ownPorts().includes(one)));
  process.kill(pid, 'SIGTERM');
  for (let left = 100; left && existsSync(file(pid + '.json')); left--) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(ownPorts().includes(port), false);
  put(runningFolder(), process.pid + '.json', 'damaged');
  const said = [];
  t.mock.method(console, 'warn', text => said.push(text));
  assert.deepEqual(ownPorts(), configuredPorts());
  ownPorts();
  assert.equal(said.length, 1);
  assert.match(said[0], /WARNING.*could not be read/);
});
