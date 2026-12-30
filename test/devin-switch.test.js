/** Devin in builds: Stratum decides, the person allows it on the Settings page, and the record says that nothing protected the project. */
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { devinProblem, devinSwitchFile, loadDevinSwitch, plansDevin, requireDevinAllowed } from '../lib/devin-switch.js';
import { selectBuildWork, withBuildIdentity } from '../lib/build-identity.js';
import { protectedCommand } from '../lib/build-work/commands.js';
import { buildAtWork } from '../lib/build-work/at-work.js';
import { noteUnprotected } from '../lib/build-work/unprotected.js';
import { readWork } from '../lib/build-work/record.js';
import { claimBuildStart } from '../lib/build-start-claim.js';
import { appendBuildHistory, readBuildHistory } from '../lib/build-history.js';
import { readActiveBuild, writeActiveBuild } from '../lib/build-record.js';
import { readBuildWork, readModeStart } from '../server/build-work-read.js';
import { createAuthGate } from '../server/auth-middleware.js';
import { attachDevinSwitchRoutes } from '../server/devin-switch-routes.js';
import { runBuild } from '../lib/build.js';
import { runGsd } from '../lib/gsd.js';
import { listWork } from '../lib/build-work/record.js';
import { StratumMcpClient } from '../lib/stratum-mcp-client.js';
import { resolveStratumBin } from '../lib/stratum-engine.js';
import { stratumInstallation } from '../lib/model-catalog.js';
import { fixtureWork, git, project, put } from './helpers/build-work.js';
import { standInSwitch } from './helpers/devin-switch.js';

const step = agent => ({ flows: { main: { steps: [{ id: 'a', fanout: { steps: [{ agent, do: 'x' }] } }] } } });
const OFF = { status: 'off', reason: 'devin-allowed-in-user-config' };

test('the place kept from build commands is the place Stratum reads', async () => {
  const { root } = stratumInstallation(resolveStratumBin('mcp', process.cwd()));
  const { devinSwitchPath } = await import(join(root, 'dist', 'config', 'devin-protection.js'));
  assert.equal(devinSwitchFile(), devinSwitchPath());
});

test('off: the reason is the one of Stratum. On: a Mac may start Devin, Linux may not', async t => {
  const { devin } = await standInSwitch(t);
  assert.equal(devin.available, true);
  assert.match(devin.refusal(), /Devin/);
  devin.set(true);
  assert.equal(devin.read().on, true);
  if (process.platform === 'darwin') assert.equal(devin.refusal(), null);
  else assert.match(devin.refusal(), /devin sandboxMode .*requires macOS seatbelt.*no verified Linux profile/s);
});

test('a plan that can pick Devin is found in a step, in a profile beside the workflow and in a role', async t => {
  for (const plan of [{ spec: step('devin') }, { spec: step('claude'), profiles: { a: 'devin::fast' } }, { spec: step('$.input.implementer_agent'), roles: ['devin', undefined] }]) assert.equal(plansDevin(plan), true);
  // A text that only speaks of Devin is no plan to use it.
  assert.equal(plansDevin({ spec: { ...step('claude'), title: 'devin' }, profiles: { a: 'codex' }, roles: ['claude', null] }), false);
  const { devin } = await standInSwitch(t);
  await assert.rejects(requireDevinAllowed({ spec: step('devin') }, { devin }), error => error.code === 'BUILD_DEVIN_REFUSED' && error.message.endsWith(devin.refusal()));
  assert.equal(await devinProblem({ spec: step('claude') }, { devin: { refusal: () => assert.fail('not asked') } }), null);
  if (process.platform !== 'darwin') return;
  devin.set(true);
  await requireDevinAllowed({ spec: step('devin') }, { devin });
});

test('before the click: the kind of build whose workflow uses Devin is held with that reason, the others are not', async t => {
  const root = project(t);
  put(root, 'pipelines/build.stratum.yaml', JSON.stringify({ version: 1, ...step('devin') }));
  put(root, 'pipelines/bug-fix.stratum.yaml', JSON.stringify({ version: 1, ...step('claude') }));
  const { devin } = await standInSwitch(t);
  const start = await readModeStart(root, { mode: 'feature', devin });
  assert.equal(start.state, 'held');
  assert.ok(start.why.endsWith(devin.refusal()));
  assert.equal((await readModeStart(root, { mode: 'bug', devin })).state, 'ready');
  assert.equal((await readModeStart(root, { mode: 'gsd', devin })).state, 'ready');
  if (process.platform !== 'darwin') return;
  devin.set(true);
  assert.equal((await readModeStart(root, { mode: 'feature', devin })).state, 'ready');
});

test('a command of a build cannot write, replace, link or move the switch', { skip: process.platform !== 'darwin' && 'On Linux Devin never starts in a build' }, async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  const { path, dir } = await standInSwitch(t);
  const run = command => { const [binary, args] = protectedCommand(work, command, undefined, path); try { execFileSync(binary, args, { cwd: work.root, stdio: 'pipe' }); return true; } catch { return false; } };
  const before = readFileSync(path, 'utf8');
  const yes = "printf '[protectedRoots]\\nallowDevin = true\\n'";
  assert.equal(run(yes + " > ours && test -s ours"), true); // the command itself works
  for (const command of [yes + " > '" + path + "'", "mv ours '" + path + "'", "rm '" + path + "'", "mv '" + dir + "' '" + dir + "-old'",
    "ln '" + path + "' linked && " + yes + ' > linked']) assert.equal(run(command), false, command);
  assert.equal(readFileSync(path, 'utf8'), before);
  assert.equal(run("echo x > '" + join(dir, 'beside') + "'"), true); // the rest of that folder is not held
});

test('the copy, the record of the build and the history all say that nothing protected the project', async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  const data = join(root, '.compose', 'data');
  mkdirSync(data, { recursive: true });
  const record = { featureCode: work.code, flowId: 'flow-1', pid: process.pid, startedAt: new Date().toISOString(), status: 'running' };
  withBuildIdentity(() => {
    work.flowId = 'flow-1';
    selectBuildWork(work);
    writeActiveBuild(data, record);
    noteUnprotected(undefined);
    noteUnprotected({ status: 'on' });
    assert.equal(readActiveBuild(data).writeProtection, undefined);
    noteUnprotected(OFF);
    writeActiveBuild(data, { ...record }); // a later write of the driver does not know of it
    appendBuildHistory(data, { ...record, status: 'complete', workflow: 'build' });
    appendBuildHistory(data, { ...record, featureCode: 'OTHER', status: 'complete', workflow: 'build' });
  });
  assert.deepEqual(readWork(root, work.id).writeProtection, OFF);
  assert.deepEqual(readActiveBuild(data).writeProtection, OFF);
  assert.deepEqual(readBuildWork(root).find(row => row.id === work.id).writeProtection, OFF);
  const history = readBuildHistory(data);
  assert.deepEqual(history.find(row => row.featureCode === work.code).writeProtection, OFF);
  assert.equal(history.find(row => row.featureCode === 'OTHER').writeProtection, undefined);
});

test('a build at work is seen from its private copy, whatever project it belongs to', t => {
  // A home of its own: tests beside this one have builds at work in the shared one.
  const shared = process.env.HOME;
  const home = process.env.HOME = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_home_')));
  t.after(() => { if (shared === undefined) delete process.env.HOME; else process.env.HOME = shared; rmSync(home, { recursive: true, force: true }); });
  const root = project(t);
  const work = fixtureWork(t, root);
  const copies = join(work.root, '..', '..');
  assert.equal(realpathSync(copies), join(home, '.compose', 'builds'));
  assert.equal(buildAtWork(realpathSync(copies)), null);
  const release = claimBuildStart(root, work.code, 'feature');
  try { assert.equal(buildAtWork(realpathSync(copies)), work.code); } finally { release(); }
});

test('build and guided build: refused before a copy is made, with the reason of Stratum', async t => {
  const root = project(t);
  mkdirSync(join(root, '.compose'), { recursive: true });
  put(root, '.compose/compose.json', JSON.stringify({ version: 1, capabilities: { stratum: true } }));
  put(root, 'docs/features/FEAT-1/feature.json', JSON.stringify({ code: 'FEAT-1', description: 'One', status: 'PLANNED' }));
  put(root, 'docs/features/FEAT-1/blueprint.md', '# One\n\n## Boundary Map\n\n### S01: one\n\nFile Plan: `one.js` (new)\n\nProduces:\n  one.js → one (function)\n\nConsumes: nothing\n');
  put(root, 'pipelines/build.stratum.yaml', readFileSync(new URL('../pipelines/build.stratum.yaml', import.meta.url), 'utf8'));
  put(root, 'one.js', 'export function one() {}\n');
  put(root, 'pipelines/gsd.stratum.yaml', readFileSync(new URL('../pipelines/gsd.stratum.yaml', import.meta.url), 'utf8').replace(/agent: claude\S*/, 'agent: devin'));
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'a feature');
  const { devin } = await standInSwitch(t);
  const refused = error => error.code === 'BUILD_DEVIN_REFUSED' && error.message.endsWith(devin.refusal());
  await assert.rejects(runBuild('FEAT-1', { cwd: root, implementer: 'devin', reviewer: 'codex', skipTriage: true, devinSwitch: devin }), refused);
  await assert.rejects(runGsd('FEAT-1', { cwd: root, devinSwitch: devin }), refused);
  assert.deepEqual(listWork(root), []);
});

test('a run of Devin is on the record from the answer of Stratum, also when the run failed', async t => {
  const root = project(t);
  const server = join(root, 'engine.mjs');
  const sdk = new URL('../node_modules/@modelcontextprotocol/sdk/dist/esm/', import.meta.url).href;
  writeFileSync(server, `
    import { Server } from '${sdk}server/index.js';
    import { StdioServerTransport } from '${sdk}server/stdio.js';
    import { CallToolRequestSchema, ListToolsRequestSchema } from '${sdk}types.js';
    const engine = new Server({ name: 'stand-in', version: '1' }, { capabilities: { tools: {} } });
    engine.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'stratum_agent_run', inputSchema: { type: 'object', properties: { agent: {}, prompt: {}, cwd: {} } } }] }));
    engine.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const off = { status: 'off', reason: 'devin-allowed-in-user-config' };
      if (params.name === 'stratum_cancel_agent_run') return { content: [{ type: 'text', text: JSON.stringify({ status: 'cancelled', writeProtection: off }) }] };
      if (params.name === 'stratum_audit') throw Object.assign(new Error('no such flow'), { code: -32000, data: { code: 'flow_not_running', writeProtection: off } });
      const writeProtection = params.arguments.prompt === 'protected' ? undefined : { status: 'off', reason: 'devin-allowed-in-user-config' };
      if (params.arguments.prompt === 'fail') throw Object.assign(new Error('it failed'), { code: -32000, data: { code: 'AGENT_FAILED', writeProtection } });
      return { content: [{ type: 'text', text: JSON.stringify(params.arguments.prompt === 'envelope'
        ? { status: 'error', error: { code: 'AGENT_FAILED', message: 'it failed' }, writeProtection } : { text: 'done', writeProtection }) }] };
    });
    await engine.connect(new StdioServerTransport());`);
  const stratum = new StratumMcpClient();
  await stratum.connect({ command: process.execPath, args: [server], cwd: root });
  t.after(() => stratum.close());
  // Each asks for Codex: only what Stratum answers can put it on the record here.
  for (const [prompt, expected] of [['protected', undefined], ['done', OFF], ['fail', OFF], ['envelope', OFF]]) {
    const work = fixtureWork(t, root, 'RUN-' + prompt.toUpperCase());
    await withBuildIdentity(async () => { selectBuildWork(work); await stratum.runAgentText('codex', prompt, { cwd: work.cwd }).catch(error => assert.match(prompt + error.message, /^(fail|envelope).*it failed/)); });
    assert.deepEqual(readWork(root, work.id).writeProtection, expected, prompt);
  }
  // The answer to a cancellation and the refusal of another tool say it too.
  for (const [name, ask] of [['CANCEL', () => stratum.cancelAgentRun('run-1')], ['REFUSED', () => stratum.audit('flow-1')]]) {
    const work = fixtureWork(t, root, 'RUN-' + name);
    await withBuildIdentity(async () => { selectBuildWork(work); await ask().catch(error => assert.match(name + error.message, /^REFUSED.*no such flow/)); });
    assert.deepEqual(readWork(root, work.id).writeProtection, OFF, name);
  }
});

async function served(t, { gate, ...options }) {
  const app = express();
  if (gate) app.use(gate);
  app.use(express.json());
  attachDevinSwitchRoutes(app, options);
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const token = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = 'the-person';
  t.after(() => { if (token === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = token; });
  const url = 'http://127.0.0.1:' + server.address().port + '/api/settings/devin';
  const answer = async res => ({ status: res.status, body: await res.json() });
  return { get: async key => answer(await fetch(url, { headers: key ? { 'x-compose-token': key } : {} })),
    post: async (body, key = 'the-person') => answer(await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(key && { 'x-compose-token': key }) }, body: JSON.stringify(body) })) };
}

test('Settings: only the person with the normal token, only after the warning, and never while a build runs', async t => {
  const { devin, path } = await standInSwitch(t);
  let busy = null;
  const page = await served(t, { load: async () => devin, buildAtWork: () => busy });
  const { body: shown } = await page.get();
  assert.deepEqual([shown.available, shown.on, shown.path, shown.mayChange], [true, false, path, true]);
  assert.equal(shown.warning, devin.warning);
  const yes = { on: true, warning: shown.warning };
  for (const key of [null, 'another']) assert.equal((await page.post(yes, key)).status, 401);
  assert.equal((await page.post({ on: 'true', warning: shown.warning })).status, 400);
  assert.equal((await page.post({ on: true })).status, 409);
  busy = 'FEAT-1';
  assert.match((await page.post(yes)).body.error, /FEAT-1/);
  assert.equal(devin.read().on, false);
  busy = null;
  assert.equal((await page.post(yes)).body.on, true);
  assert.match(readFileSync(path, 'utf8'), /^# mine\n[^]*allowDevin = true/);
  busy = 'FEAT-1'; // off is always possible
  assert.equal((await page.post({ on: false })).body.on, false);
});

test('Settings: a paired phone may look, and is refused with its own key', async t => {
  const { devin } = await standInSwitch(t);
  // Phone access is on: the gate knows this phone by its pairing. The page on the computer shows the normal token.
  const gate = createAuthGate({ store: { verifyAccessToken: jwt => (jwt === 'the-phone' ? { ok: true, device_id: 'd1', name: 'phone' } : { ok: false, code: 'TokenInvalid' }) } });
  const page = await served(t, { gate, load: async () => devin, buildAtWork: () => null });
  const yes = { on: true, warning: devin.warning };
  assert.ok([401, 403].includes((await page.post(yes, 'the-phone')).status));
  assert.equal(devin.read().on, false);
  assert.equal((await page.get('the-phone')).body.mayChange, false);
  assert.equal((await page.get('the-person')).body.mayChange, true);
  assert.equal((await page.post(yes)).body.on, true);
});

test('Settings: a Stratum without the switch says so and changes nothing', async t => {
  const page = await served(t, { load: async () => ({ available: false, warning: null, read: () => ({ on: false }), refusal: () => 'no', set: () => assert.fail('called') }) });
  assert.equal((await page.get()).body.available, false);
  assert.equal((await page.post({ on: true, warning: null })).status, 409);
});
