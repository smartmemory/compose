// tree-wide: reads every pipeline under pipelines
/**
 * Settings say for whom a value is, where it comes from and which version was read (A11-G3, A13-F5, A13-F11, rows B-ST1, B-ST2).
 * A real Express server over a real store in a temporary folder.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SettingsStore } from '../server/settings-store.js';
import Ajv from 'ajv';
import { createAuthGate } from '../server/auth-middleware.js';
import { pipelineStepIds } from '../server/settings-meta.js';
import { attachSettingsRoutes } from '../server/settings-routes.js';

const CONTRACT = {
  phases: [{ id: 'prd', defaultPolicy: 'skip' }, { id: 'plan', defaultPolicy: 'gate' }, { id: 'execute', defaultPolicy: 'flag' }],
  iterationDefaults: { review: { maxIterations: 4 }, coverage: { maxIterations: 15 } },
  policyModes: ['gate', 'flag', 'skip'],
};
const dirs = [];
const servers = [];
const folder = () => { const d = mkdtempSync(join(tmpdir(), 'settings-scope-')); dirs.push(d); return d; };
const saved = (dir) => JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));

async function serve(dir) {
  const sent = [];
  const app = express();
  app.use(express.json());
  attachSettingsRoutes(app, { settingsStore: new SettingsStore(dir, CONTRACT, { stepIds: () => ['design_gate'] }), broadcastMessage: (m) => sent.push(m) });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  servers.push(server);
  const call = async (method, path = '', body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/settings${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json() };
  };
  return { call, sent };
}

after(() => { servers.forEach((s) => s.close()); dirs.forEach((d) => rmSync(d, { recursive: true, force: true })); });

describe('what a read says', () => {
  test('only a saved project delivery rule permits no tests, and command discovery is read-only', async () => {
    const dir = folder();
    const { call } = await serve(dir);
    const initial = (await call('GET')).body;
    assert.equal(initial.delivery.tests, 'required');
    assert.equal(initial.fields['delivery.tests'].scope, 'rule');
    assert.equal(initial.mergeCheck.timeoutSeconds, 120);
    assert.equal((await call('PATCH', '', { mergeCheck: { command: 'false' } })).status, 400);
    for (const delivery of [null, [], {}, { tests: 'skip' }, { tests: 'no-tests', extra: 1 }]) {
      assert.equal((await call('PATCH', '', { delivery })).status, 400);
    }
    const changes = { delivery: { tests: 'no-tests' } };
    const draft = (await call('PUT', '/draft', { revision: initial.revision, draftRevision: null, changes })).body;
    assert.equal(draft.delivery.tests, 'required');
    assert.deepEqual(draft.draft.changes, changes);
    const applied = await call('POST', '/draft/apply', { revision: initial.revision, draftRevision: draft.draft.revision });
    assert.equal(applied.status, 200);
    assert.equal(applied.body.delivery.tests, 'no-tests');
    assert.equal(saved(dir).delivery.tests, 'no-tests');
    assert.equal(saved(dir).mergeCheck, undefined);
    assert.equal((await call('PATCH', '', { revision: initial.revision, delivery: { tests: 'required' } })).status, 409);
    const reset = await call('POST', '/reset', { section: 'delivery', revision: applied.body.revision });
    assert.equal(reset.body.delivery.tests, 'required');
  });

  test('every value has its scope and its origin, and a saved one its default beside it', async () => {
    const { call } = await serve(folder());
    await call('PATCH', '', { ui: { theme: 'light' }, policies: { prd: 'gate' } });
    const { fields } = (await call('GET')).body;
    assert.deepEqual(fields['ui.theme'], { scope: 'personal', origin: 'saved', default: 'system' });
    assert.deepEqual(fields['ui.density'], { scope: 'personal', origin: 'default', default: 'comfortable' });
    assert.deepEqual(fields['policies.prd'], { scope: 'rule', origin: 'saved', default: 'skip' });
    assert.deepEqual(fields['iterations.review.maxIterations'], { scope: 'project', origin: 'default', default: 4 });
    assert.equal(fields['capabilities.enforcement'].scope, 'rule');
    assert.equal(fields['models.interactive'].scope, 'project');
  });

  test('a model taken from the environment says so', async () => {
    const before = process.env.CLAUDE_MODEL;
    process.env.CLAUDE_MODEL = 'model-of-the-shell';
    try {
      const { call } = await serve(folder());
      assert.deepEqual((await call('GET')).body.fields['models.agentRun'], { scope: 'project', origin: 'environment', default: 'model-of-the-shell' });
    } finally { if (before === undefined) delete process.env.CLAUDE_MODEL; else process.env.CLAUDE_MODEL = before; }
  });

  test('the version changes with a saved value and is the same after a restart', async () => {
    const dir = folder();
    const { call } = await serve(dir);
    const first = (await call('GET')).body.revision;
    assert.match(first, /^[0-9a-f]{16}$/);
    const second = (await call('PATCH', '', { ui: { theme: 'dark' } })).body.revision;
    assert.notEqual(second, first);
    assert.equal(new SettingsStore(dir, CONTRACT).get().revision, second);
  });

  test('a good change made in the file by hand is read, and a later save keeps it', async () => {
    const dir = folder();
    const { call } = await serve(dir);
    const { revision } = (await call('PATCH', '', { ui: { theme: 'dark' } })).body;
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ ui: { theme: 'dark' }, policies: { plan: 'flag' } }));
    const now = (await call('GET')).body;
    assert.equal(now.policies.plan, 'flag');
    assert.notEqual(now.revision, revision);
    await call('PATCH', '', { ui: { theme: 'light' } });
    assert.deepEqual(saved(dir), { ui: { theme: 'light' }, policies: { plan: 'flag' } });
  });
});

test('an answer with a draft is what the contract says, and the shipped steps are known names', async () => {
  const { call } = await serve(folder());
  const { revision } = (await call('GET')).body;
  const answer = (await call('PUT', '/draft', { changes: { policies: { plan: 'skip' } }, revision, draftRevision: null })).body;
  const schema = JSON.parse(readFileSync(new URL('../contracts/settings.schema.json', import.meta.url), 'utf8'));
  const check = new Ajv({ strict: false }).compile(schema);
  assert.ok(check(answer), JSON.stringify(check.errors));
  assert.ok(pipelineStepIds([new URL('../pipelines', import.meta.url).pathname]).includes('design_gate'));
});

describe('a save made on an older version', () => {
  test('is refused with the newer values, and nothing is written', async () => {
    const dir = folder();
    const { call } = await serve(dir);
    const { revision } = (await call('GET')).body;
    const first = await call('PATCH', '', { revision, policies: { plan: 'flag' } });
    assert.equal(first.status, 200);
    const second = await call('PATCH', '', { revision, policies: { plan: 'skip' } });
    assert.equal(second.status, 409);
    assert.equal(second.body.code, 'SETTINGS_CHANGED');
    assert.equal(second.body.settings.policies.plan, 'flag');
    assert.equal(second.body.settings.revision, first.body.revision);
    assert.equal(saved(dir).policies.plan, 'flag');
    assert.equal(JSON.stringify(saved(dir)).includes('revision'), false);
  });

  test('a reset asks for the version too, and a save without one works as before', async () => {
    const { call } = await serve(folder());
    const { revision } = (await call('GET')).body;
    assert.equal((await call('PATCH', '', { ui: { theme: 'dark' } })).status, 200);
    assert.equal((await call('POST', '/reset', { revision })).status, 409);
    assert.equal((await call('GET')).body.ui.theme, 'dark');
    assert.equal((await call('POST', '/reset', {})).status, 200);
  });
});

describe('what is refused', () => {
  test('a save that cannot be written names no folder', { skip: process.getuid?.() === 0 }, async () => {
    const dir = folder();
    const { call } = await serve(dir);
    chmodSync(dir, 0o500);
    try {
      const res = await call('PATCH', '', { ui: { theme: 'dark' } });
      assert.notEqual(res.status, 200);
      assert.equal(res.body.error.includes(dir), false, res.body.error);
      assert.equal(res.body.error.includes('settings.json'), false, res.body.error);
    } finally { chmodSync(dir, 0o700); }
  });

  test('an unknown phase name, not a step of a pipeline or one that is saved already', async () => {
    const dir = folder();
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ policies: { old_step: 'gate' } }));
    const { call } = await serve(dir);
    const res = await call('PATCH', '', { policies: { no_such_phase: 'gate' } });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /no_such_phase/);
    assert.equal((await call('PATCH', '', { policies: { design_gate: 'flag' } })).status, 200);
    assert.equal((await call('PATCH', '', { policies: { old_step: 'flag' } })).status, 200);
    assert.deepEqual(Object.keys(saved(dir).policies).sort(), ['design_gate', 'old_step']);
  });

  test('display values that do not exist', async () => {
    const { call } = await serve(folder());
    for (const ui of [{ density: 'tiny' }, { textSize: 9 }, { textSize: 21 }, { textSize: '13' }, { contrast: 'max' }, { motion: 'fast' }]) {
      assert.equal((await call('PATCH', '', { ui })).status, 400, JSON.stringify(ui));
    }
    const ok = await call('PATCH', '', { ui: { density: 'compact', textSize: 16, contrast: 'high', motion: 'reduced' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.ui.textSize, 16);
  });
});

test('a phone cannot write, apply or drop a draft', async () => {
  const store = { verifyAccessToken: () => ({ ok: true, device_id: 'd', name: 'phone' }) };
  const app = express();
  app.use(express.json());
  app.use(createAuthGate({ store, allowlist: [] }));
  const dir = folder();
  attachSettingsRoutes(app, { settingsStore: new SettingsStore(dir, CONTRACT), broadcastMessage: () => {} });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  servers.push(server);
  for (const [method, path] of [['PUT', ''], ['POST', '/apply'], ['DELETE', '']]) {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/settings/draft${path}`, { method, headers: { Authorization: 'Bearer phone', 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 403, method);
  }
});

describe('a rule change kept as a draft', () => {
  const changes = { policies: { plan: 'flag' }, iterations: { review: { maxIterations: 6 } } };
  let dir; let call; let sent; let settings;
  before(async () => {
    dir = folder();
    ({ call, sent } = await serve(dir));
    settings = (await call('GET')).body;
  });

  test('is not in effect, does not touch the rules on disk and is there after a restart', async () => {
    const res = await call('PUT', '/draft', { changes, revision: settings.revision, draftRevision: null });
    assert.equal(res.status, 200);
    assert.equal(res.body.policies.plan, 'gate');
    assert.equal(res.body.revision, settings.revision);
    assert.deepEqual(res.body.draft.changes, changes);
    assert.deepEqual(res.body.draft.before, { 'policies.plan': 'gate', 'iterations.review.maxIterations': 4 });
    assert.ok(Date.parse(res.body.draft.savedAt));
    assert.equal(saved(dir).policies, undefined);
    assert.equal(sent.at(-1).settings.draft.revision, res.body.draft.revision);
    assert.deepEqual(new SettingsStore(dir, CONTRACT).get().draft, res.body.draft);
  });

  test('an invalid limit is refused and the draft before it stays', async () => {
    const now = (await call('GET')).body;
    const bad = await call('PUT', '/draft', { changes: { iterations: { review: { maxIterations: 0 } } }, revision: now.revision, draftRevision: now.draft.revision });
    assert.equal(bad.status, 400);
    assert.deepEqual((await call('GET')).body.draft, now.draft);
  });

  test('a second window cannot replace a draft it has not seen', async () => {
    const now = (await call('GET')).body;
    const res = await call('PUT', '/draft', { changes: { policies: { prd: 'gate' } }, revision: now.revision, draftRevision: null });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'DRAFT_CHANGED');
    assert.deepEqual(res.body.settings.draft, now.draft);
  });

  test('a value changed since then is named, and the draft does not go into effect on an old version', async () => {
    const old = (await call('GET')).body;
    const now = (await call('PATCH', '', { policies: { plan: 'skip' } })).body;
    assert.deepEqual(now.draft.moved, ['policies.plan']);
    const res = await call('POST', '/draft/apply', { revision: old.revision, draftRevision: old.draft.revision });
    assert.equal(res.status, 409);
    assert.equal(saved(dir).policies.plan, 'skip');
  });

  test('a reset keeps it, putting it into effect ends it', async () => {
    const reset = (await call('POST', '/reset', {})).body;
    assert.deepEqual(reset.draft.changes, changes);
    const res = await call('POST', '/draft/apply', { revision: reset.revision, draftRevision: reset.draft.revision });
    assert.equal(res.status, 200);
    assert.equal(res.body.policies.plan, 'flag');
    assert.equal(res.body.iterations.review.maxIterations, 6);
    assert.equal(res.body.draft, undefined);
    assert.deepEqual(saved(dir), changes);
  });

  test('it can be thrown away, and only rules and project defaults go into one', async () => {
    const now = (await call('GET')).body;
    assert.equal((await call('PUT', '/draft', { changes: { ui: { theme: 'dark' } }, revision: now.revision, draftRevision: null })).status, 400);
    assert.equal((await call('PUT', '/draft', { changes: {}, revision: now.revision, draftRevision: null })).status, 400);
    const kept = (await call('PUT', '/draft', { changes: { policies: { prd: 'gate' } }, revision: now.revision, draftRevision: null })).body;
    assert.equal((await call('DELETE', '/draft', { draftRevision: 'old' })).status, 409);
    const gone = await call('DELETE', '/draft', { draftRevision: kept.draft.revision });
    assert.equal(gone.status, 200);
    assert.equal(gone.body.draft, undefined);
    assert.equal('draft' in saved(dir), false);
    assert.equal(existsSync(join(dir, 'settings.json')), true);
  });
});
