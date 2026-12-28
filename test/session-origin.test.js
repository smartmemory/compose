/** B-SE1, B-SE2 (COMP-ROOM-PROJECT): a session names project, work and attempt from its start; the history without a code lists every session. */
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Ajv from 'ajv';
import { SessionManager } from '../server/session-manager.js';
import { attachSessionRoutes } from '../server/session-routes.js';
import { hooksForProject } from '../server/agent-hooks.js';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const check = new Ajv({ allowUnionTypes: true, strict: false }).compile(JSON.parse(readFileSync(new URL('../contracts/session.schema.json', import.meta.url), 'utf8')));
const fits = (s) => assert.ok(check(s), JSON.stringify(check.errors));

function world(stored = null) {
  const root = mkdtempSync(join(tmpdir(), 'session-origin-'));
  dirs.push(root);
  mkdirSync(join(root, '.compose', 'data'), { recursive: true });
  writeFileSync(join(root, '.compose', 'compose.json'), JSON.stringify({ project: { name: 'northwind', label: 'Northwind' } }));
  const sessionsFile = join(root, '.compose', 'data', 'sessions.json');
  if (stored) writeFileSync(sessionsFile, JSON.stringify(stored));
  const manager = new SessionManager({ sessionsFile, projectRoot: root, featureRoot: join(root, 'features') });
  const h = {};
  const add = (verb) => (p, fn) => { h[`${verb} ${p}`] = fn; };
  const items = { 'ACC-16': { id: 'item-16', lifecycle: { currentPhase: 'implement', phaseHistory: [] } } };
  attachSessionRoutes({ get: add('GET'), post: add('POST') }, { sessionManager: manager, scheduleBroadcast() {}, broadcastMessage() {}, spawnJournalAgent() {}, projectRoot: root, store: { getItemByFeatureCode: (c) => items[c] ?? null } });
  const call = (key, { body = {}, query = {} } = {}) => new Promise((resolve, reject) => {
    let status = 200;
    const res = { status(c) { status = c; return this; }, json: (b) => resolve({ status, body: b }) };
    Promise.resolve(h[key]({ body, query }, res)).catch(reject);
  });
  return { root, manager, call, sessionsFile };
}
const start = (w, body) => w.call('POST /api/session/start', { body: { source: 'startup', ...body } });
const current = async (w, query) => (await w.call('GET /api/session/current', { query })).body.session;

describe('the start names project, work and attempt', () => {
  it('current, history and the list on screen carry all three, also after the end', async () => {
    const w = world();
    await start(w, { sessionId: 'S-284', featureCode: 'ACC-16', attemptId: 'attempt-1' });
    const s = await current(w, {});
    assert.deepEqual([s.project, s.featureCode, s.featureItemId, s.attemptId, s.phaseAtBind], ['Northwind', 'ACC-16', 'item-16', 'attempt-1', 'implement']);
    assert.ok(s.projectId);
    const [row] = w.manager.getRecentSessions();
    assert.deepEqual([row.project, row.featureCode, row.attemptId], ['Northwind', 'ACC-16', 'attempt-1']);
    await w.call('POST /api/session/end', { body: { sessionId: 'S-284' } });
    const { sessions } = (await w.call('GET /api/session/history', { query: { featureCode: 'ACC-16' } })).body;
    assert.deepEqual([sessions[0].project, sessions[0].attemptId, sessions[0].unresolved], ['Northwind', 'attempt-1', null]);
    fits(sessions[0]);
  });
  it('a crash keeps them', async () => {
    const w = world();
    await start(w, { sessionId: 'S-1', featureCode: 'ACC-16', attemptId: 'attempt-1' });
    const again = new SessionManager({ sessionsFile: w.sessionsFile, projectRoot: w.root });
    again.takeUpOpenSessions();
    const [row] = again.getRecentSessions();
    assert.deepEqual([row.project, row.featureCode, row.attemptId], ['Northwind', 'ACC-16', 'attempt-1']);
  });
  it('a second start of the same session fills gaps and never replaces what the first one said', async () => {
    const w = world();
    await start(w, { sessionId: 'S-1', attemptId: 'attempt-1' });
    await start(w, { sessionId: 'S-1', featureCode: 'ACC-16', attemptId: 'attempt-2' });
    const s = await current(w, {});
    assert.deepEqual([s.featureCode, s.attemptId], ['ACC-16', 'attempt-1']);
  });
  it('a name that is not in this project binds nothing and stays readable; no name is unknown', async () => {
    const w = world();
    const a = await start(w, { sessionId: 'S-1', featureCode: 'OTHER-1' });
    assert.equal(a.status, 200, 'the agent starts all the same');
    const s = await current(w, {});
    assert.deepEqual([s.featureCode, s.startedFor, s.unresolved, s.attemptId], [null, 'OTHER-1', 'not_in_project', null]);
    await start(w, { sessionId: 'S-2', featureCode: '../../etc', attemptId: { a: 1 } });
    const t = await current(w, {});
    assert.deepEqual([t.featureCode, t.startedFor, t.attemptId, t.unresolved], [null, null, null, 'none_recorded']);
  });
  it('A08-Na: a feature that is on the roadmap and has no item yet is the work of the session', async () => {
    const w = world();
    writeFileSync(join(w.root, 'ROADMAP.md'), '# Roadmap\n\n| # | Feature | Item | Status |\n|---|---|---|---|\n| 1 | RD-4 | Export | PLANNED |\n');
    await start(w, { sessionId: 'S-1', featureCode: 'RD-4' });
    const { sessions } = (await w.call('GET /api/session/history')).body;
    assert.deepEqual([sessions[0].featureCode, sessions[0].featureItemId, sessions[0].startedFor, sessions[0].unresolved], ['RD-4', null, null, null]);
    fits(sessions[0]);
    assert.equal((await current(w, { featureCode: 'RD-4' })).featureCode, 'RD-4');
    await w.call('POST /api/session/end', { body: { sessionId: 'S-1' } });
    assert.equal((await w.call('GET /api/session/history', { query: { featureCode: 'RD-4' } })).body.sessions.length, 1);
    await start(w, { sessionId: 'S-2' });
    assert.deepEqual((await w.call('POST /api/session/bind', { body: { featureCode: 'RD-4' } })).body.bound, true);
  });
  it('the attempt of a report is not taken for the attempt of the session', async () => {
    const w = world();
    w.manager.recordActivity('Read', 'reading', 'a', {}, [], { sessionId: 'S-9', attemptId: 'sub-1', eventId: 'e' });
    assert.equal(w.manager.getRecentSessions()[0].attemptId, null);
  });
});

describe('GET /api/session/history without a feature code', () => {
  const old = { id: 'session-old', startedAt: '2026-01-01T00:00:00.000Z', endedAt: '2026-01-01T01:00:00.000Z', source: 'startup', toolCount: 3, items: {}, blocks: [], commits: [], errors: [], transcriptPath: '/secret/path', featureCode: null };
  it('lists the sessions tied to nothing with the reason, the open ones too, old ones unknown', async () => {
    const w = world([old]);
    await start(w, { sessionId: 'S-1', featureCode: 'ACC-16' });
    const { status, body } = await w.call('GET /api/session/history');
    assert.equal(status, 200);
    assert.deepEqual(body.sessions.map((s) => [s.featureCode, s.project, s.attemptId, s.unresolved]), [['ACC-16', 'Northwind', null, null], [null, null, null, 'none_recorded']]);
    assert.ok(body.sessions.every((s) => !('transcriptPath' in s)), 'no file path in the list of all');
    body.sessions.forEach(fits);
    assert.equal((await w.call('GET /api/session/history', { query: { limit: '1' } })).body.sessions.length, 1);
    assert.equal(JSON.parse(readFileSync(w.sessionsFile, 'utf8')).length, 1, 'reading writes nothing');
  });
  it('a code that is not one text is refused', async () => {
    assert.equal((await world().call('GET /api/session/history', { query: { featureCode: ['A', 'B'] } })).status, 400);
  });
});

describe('the agent server says what it started', () => {
  it('its start hook sends work and attempt', async () => {
    const sent = [];
    const real = globalThis.fetch;
    globalThis.fetch = async (url, o) => { sent.push([new URL(url).pathname, JSON.parse(o.body)]); return { ok: true }; };
    try {
      const w = world();
      const hooks = hooksForProject({ targetRoot: w.root, dataDir: join(w.root, '.compose', 'data') }, { featureCode: 'ACC-16', attemptId: 'attempt-1' });
      await hooks.SessionStart[0].hooks[0]({ session_id: 'S-1', source: 'startup' });
    } finally { globalThis.fetch = real; }
    assert.deepEqual(sent, [['/api/session/start', { source: 'startup', sessionId: 'S-1', featureCode: 'ACC-16', attemptId: 'attempt-1' }]]);
  });
});
