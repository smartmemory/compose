/**
 * A gate notices that the file it is about has changed since it was shown, and an answer that names no version is refused.
 * Real store, real routes, real files; every caller that answers a gate goes through the real route.
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import express from 'express';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { VisionServer } from '../server/vision-server.js';
import { gateReview } from '../server/gate-review.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { answerGate, openGateAsk, gatePostId } from '../lib/notify-gate.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = 'docs/plan.md';
let ctx;

beforeEach(async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gate-file-')));
  const dataDir = join(root, '.compose', 'data');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, '.compose', 'compose.json'), '{}');
  writeFileSync(join(root, FILE), '# Plan\nfirst text\n');
  const store = new VisionStore(dataDir);
  const sent = { broadcasts: 0 };
  const app = express();
  app.use(express.json());
  attachVisionRoutes(app, { store, scheduleBroadcast: () => { sent.broadcasts++; }, broadcastMessage: (message) => ctx?.told?.(message), projectRoot: root });
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  ctx = { root, dataDir, store, sent, server, port: server.address().port, ws: deriveId({ root }).id };
});
afterEach(async () => {
  await new Promise((done) => ctx.server.close(done));
  rmSync(ctx.root, { recursive: true, force: true });
});

const write = (text) => writeFileSync(join(ctx.root, FILE), text);
async function http(method, path, body) {
  const res = await fetch(`http://127.0.0.1:${ctx.port}${path}`, {
    method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const open = async (over = {}) => (await http('POST', '/api/vision/gates', { flowId: 'f', stepId: 'plan_gate', artifact: FILE, ...over })).body;
const read = async (id) => (await http('GET', `/api/vision/gates/${id}`)).body;
const answer = (id, reviewVersion, over = {}) => http('POST', `/api/vision/gates/${id}/resolve`, { outcome: 'approve', workspaceId: ctx.ws, reviewVersion, ...over });
const stored = (id) => ctx.store.gates.get(id);

// ---------------------------------------------------------------------------
// 1. The route
// ---------------------------------------------------------------------------

test('an answer to a gate whose file changed since it was shown is refused, and the pages get the new version', async () => {
  const { id } = await open();
  const shown = await read(id);
  write('# Plan\nsecond text\n');
  const before = ctx.sent.broadcasts;
  const refused = await answer(id, shown.reviewVersion);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'ReviewChanged');
  assert.equal(stored(id).status, 'pending');
  assert.equal(ctx.sent.broadcasts, before + 1);

  const now = await read(id);
  assert.equal(now.artifactChange, 'changed');
  assert.equal(now.artifactNow, '# Plan\nsecond text\n', 'the person reads what they decide on');
  const accepted = await answer(id, now.reviewVersion);
  assert.equal(accepted.status, 200);
  assert.equal(stored(id).reviewedVersion, now.reviewVersion);
  assert.equal(stored(id).artifactNow, undefined, 'the added fields are not stored');
});

test('a file that goes away, cannot be read or leads out of the project is a change of its own', async () => {
  const { id } = await open();
  const versions = [(await read(id)).reviewVersion];
  rmSync(join(ctx.root, FILE));
  const gone = await read(id);
  assert.equal(gone.artifactChange, 'missing');
  versions.push(gone.reviewVersion);
  const outside = join(ctx.root, '..', `outside-${process.pid}.md`);
  writeFileSync(outside, 'secret');
  try {
    symlinkSync(outside, join(ctx.root, FILE));
    const link = await read(id);
    assert.equal(link.artifactChange, 'unreadable');
    assert.doesNotMatch(JSON.stringify(link), /secret/);
    versions.push(link.reviewVersion);
  } finally { rmSync(outside, { force: true }); }
  assert.equal(new Set(versions).size, 3);
  assert.equal((await answer(id, versions[0])).body.code, 'ReviewChanged');
});

test('a file that is not a shown document is watched too', async () => {
  writeFileSync(join(ctx.root, 'spec.yaml'), 'a: 1\n');
  const { id } = await open({ artifact: 'spec.yaml' });
  const shown = await read(id);
  writeFileSync(join(ctx.root, 'spec.yaml'), 'a: 2\n');
  assert.equal((await answer(id, shown.reviewVersion)).body.code, 'ReviewChanged');
});

test('an answer that names no version is refused, and nothing is stored', async () => {
  const { id } = await open();
  for (const version of [undefined, null, '', 7]) {
    const res = await answer(id, version);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'ReviewRequired');
    assert.doesNotMatch(res.body.error, /reviewVersion/);
  }
  assert.equal(stored(id).status, 'pending');
});

test('an unchanged file is answered as before, in the reply to the creation, the list and the pages alike', async () => {
  const created = await open();
  const listed = (await http('GET', '/api/vision/gates')).body.gates[0];
  const page = VisionServer.prototype._stampedState.call({ store: ctx.store, _snapshotRoot: ctx.root }).gates[0];
  assert.equal(created.reviewVersion, listed.reviewVersion);
  assert.equal(page.reviewVersion, listed.reviewVersion);
  assert.equal(listed.artifactChange, undefined);
  assert.equal((await answer(created.id, page.reviewVersion)).status, 200);
});

/** A feature with a phase, as a build leaves it before it asks. */
function feature(over = {}) {
  const item = ctx.store.createItem({ type: 'feature', title: 'A feature' });
  ctx.store.updateLifecycle(item.id, { currentPhase: 'blueprint', featureCode: 'FEAT-1', startedAt: new Date().toISOString(), ...over });
  return item.id;
}

test('a page that was open when the question came: its first answer counts, whatever Compose works out for itself meanwhile', async () => {
  const itemId = feature();
  let shown = null; // the page reads the gate the moment it is told of it
  ctx.told = (message) => {
    if (message.type === 'gateCreated') shown = gateReview(ctx.store, ctx.store.gates.get(message.gateId), ctx.root).reviewVersion;
  };
  const { id, reviewVersion } = await open({ itemId });
  assert.ok(ctx.store.items.get(itemId).lifecycle.lifecycle_ext.drift_axes.length, 'the drift figures were worked out after the page was told');
  assert.equal(shown, reviewVersion);
  // a session at work goes on noting its branches and loops
  ctx.store.updateLifecycleExt(itemId, 'branch_lineage', { branches: [{ id: 'b1' }] });
  assert.equal((await answer(id, shown)).status, 200);
});

test('another phase, policy or feature after the page showed the question is still refused', async () => {
  const itemId = feature();
  const change = {
    phase: () => ctx.store.updateLifecycle(itemId, { ...ctx.store.items.get(itemId).lifecycle, currentPhase: 'plan' }),
    policy: () => { ctx.store.items.get(itemId).governance = 'strict'; },
    feature: () => ctx.store.updateLifecycle(itemId, { ...ctx.store.items.get(itemId).lifecycle, featureCode: 'FEAT-2' }),
  };
  for (const [what, make] of Object.entries(change)) {
    const { id } = await open({ itemId, stepId: `gate_${what}` });
    const shown = await read(id);
    make();
    assert.equal((await answer(id, shown.reviewVersion)).body.code, 'ReviewChanged', what);
  }
});

// ---------------------------------------------------------------------------
// 2. The callers
// ---------------------------------------------------------------------------

function cli(...args) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [join(REPO, 'bin', 'compose.js'), 'gate', ...args], {
      cwd: ctx.root, env: { ...process.env, COMPOSE_TARGET: ctx.root, COMPOSE_URL: `http://127.0.0.1:${ctx.port}` }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('exit', (code) => done({ code, out }));
  });
}

test('the command answers an unchanged gate, and asks to look first when the file changed', async () => {
  const first = await open();
  assert.equal((await cli('resolve', first.id, '--approve')).code, 0);
  assert.equal(stored(first.id).outcome, 'approve');

  const { id } = await open({ flowId: 'g' });
  const old = (await read(id)).reviewVersion.slice(0, 12);
  write('# Plan\nsecond text\n');
  const refused = await cli('resolve', id, '--approve');
  assert.equal(refused.code, 1);
  assert.match(refused.out, /docs\/plan\.md\) changed after the gate was opened/);
  assert.equal((await cli('resolve', id, '--approve', '--version', old)).code, 1);
  assert.equal(stored(id).status, 'pending');
  const listed = (await cli('list')).out.match(/version ([0-9a-f]{12})/)[1];
  assert.equal((await cli('resolve', id, '--approve', '--version', listed)).code, 0);
  assert.equal(stored(id).status, 'resolved');
});

test('the agent tool does the same', async () => {
  const { toolApproveGate } = await import('../server/compose-mcp-tools.js');
  const keep = { port: process.env.COMPOSE_PORT, target: process.env.COMPOSE_TARGET };
  process.env.COMPOSE_PORT = String(ctx.port);
  process.env.COMPOSE_TARGET = ctx.root;
  try {
    const { id } = await open();
    write('# Plan\nsecond text\n');
    await assert.rejects(toolApproveGate({ gateId: id, outcome: 'revised' }), /changed after the gate was opened/);
    assert.equal(stored(id).status, 'pending');
    await toolApproveGate({ gateId: id, outcome: 'revised', version: (await read(id)).reviewVersion.slice(0, 12) });
    assert.equal(stored(id).outcome, 'revise');
    const next = await open({ flowId: 'g' });
    await toolApproveGate({ gateId: next.id, outcome: 'revised' });
    assert.equal(stored(next.id).outcome, 'revise');
  } finally {
    for (const [name, value] of [['COMPOSE_PORT', keep.port], ['COMPOSE_TARGET', keep.target]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('a build records the decision its engine already holds', async () => {
  const writer = new VisionWriter(ctx.dataDir, { port: ctx.port, workspaceId: ctx.ws });
  const id = await writer.createGate('f', 'plan_gate', null, { artifact: FILE });
  write('# Plan\nsecond text\n');
  await writer.resolveGate(id, 'approve');
  assert.equal(stored(id).outcome, 'approve');
});

for (const [where, serverUp] of [['the service', true], ['the file store, with no service', false]]) {
  test(`an answer from the phone through ${where} is refused when the file changed since it was asked`, async () => {
    const env = { ...process.env, COMPOSE_NOTIFY_GATES_DIR: join(ctx.root, 'pointers') };
    const make = () => {
      const writer = new VisionWriter(ctx.dataDir, { port: ctx.port, workspaceId: ctx.ws });
      writer._serverAvailable = async () => serverUp;
      return writer;
    };
    const ask = async (flow) => {
      const writer = make();
      const id = await writer.createGate(flow, 'plan_gate', null, { artifact: FILE });
      await openGateAsk({ gateId: id, featureCode: 'F-1', summary: 's', writer, dataDir: ctx.dataDir, env, enqueue: async () => ({ ok: true }) });
      const gate = await writer.getGate(id);
      return { id, event: { post_id: gatePostId(id), value: 'approve', by: 'owner', channel: 'phone', version: gate.createdAt, payload: { gate_id: id } } };
    };
    const same = await ask('f');
    assert.equal((await answerGate(same.event, { env, writerFor: make })).reply, 'accepted');
    const other = await ask('g');
    write('# Plan\nsecond text\n');
    assert.deepEqual(await answerGate(other.event, { env, writerFor: make }),
      { reply: 'rejected', reason: 'changed since it was asked, open Compose to decide' });
    assert.equal((await make().getGate(other.id)).status, 'pending');
  });
}
