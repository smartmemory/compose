/**
 * COMP-V2-ACCEPTANCE-FIXES-1, C5-A08-1 and C5-A08-2: several agent sessions at once. The open list keeps them at every live change,
 * a message about one never changes another, and "current" for a feature is the session that runs for it.
 */
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SessionManager } from '../server/session-manager.js';
import { attachSessionRoutes } from '../server/session-routes.js';
import { attachActivityRoutes } from '../server/activity-routes.js';
import { VisionStore } from '../server/vision-store.js';
import { VisionServer } from '../server/vision-server.js';
import { toolGetCurrentSession } from '../server/compose-mcp-tools.js';
import { withProjectContext } from '../server/project-root.js';
import { handleVisionMessage } from '../src/components/vision/visionMessageHandler.js';
import { pollUntil } from './helpers/poll-until.js';

const ends = [];
after(() => ends.forEach((end) => end()));

function world() {
  const root = mkdtempSync(join(tmpdir(), 'sessions-beside-'));
  const dataDir = join(root, '.compose', 'data');
  mkdirSync(dataDir, { recursive: true });
  const sessionsFile = join(dataDir, 'sessions.json');
  const w = { root, dataDir, sessionsFile, sent: [], h: {} };
  const store = new VisionStore(dataDir);
  for (const code of ['RD-4', 'RD-5', 'RD-6']) {
    const { id } = store.createItem({ type: 'feature', title: code });
    store.updateLifecycle(id, { featureCode: code, currentPhase: 'implement', phaseHistory: [] });
  }
  w.manager = new SessionManager({ sessionsFile, projectRoot: root, featureRoot: join(root, 'features') });
  const server = new VisionServer(store, w.manager);
  server.clients.add({ readyState: 1, send: (text) => w.sent.push(JSON.parse(text)) });
  ends.push(() => { server._coalescingBuffer.stop(); rmSync(root, { recursive: true, force: true }); });
  w.server = server;
  const add = (verb) => (p, ...fns) => { w.h[`${verb} ${p}`] = fns.at(-1); };
  const app = { get: add('GET'), post: add('POST') };
  const deps = { sessionManager: w.manager, scheduleBroadcast: () => server.scheduleBroadcast(), broadcastMessage: (m) => server.broadcastMessage(m), store };
  attachSessionRoutes(app, { ...deps, spawnJournalAgent() {}, projectRoot: root });
  attachActivityRoutes(app, { ...deps, resolveItems: () => [] });
  w.call = (key, { body = {}, query = {} } = {}) => new Promise((resolve, reject) => {
    let status = 200;
    const res = { status(c) { status = c; return this; }, json: (b) => resolve({ status, body: b }) };
    Promise.resolve(w.h[key]({ body, query }, res)).catch(reject);
  });
  w.start = async (sessionId, featureCode) => (await w.call('POST /api/session/start', { body: { source: 'startup', sessionId, featureCode } })).body.sessionId;
  w.end = (sessionId) => w.call('POST /api/session/end', { body: { sessionId, reason: 'done' } });
  w.bind = async (body) => (await w.call('POST /api/session/bind', { body })).body;
  w.current = async (featureCode) => (await w.call('GET /api/session/current', { query: { featureCode } })).body;
  /** The page: what the messages sent so far make of its list and of the session it shows. */
  w.page = (state = { sessions: null, sessionState: null }) => {
    const set = (key) => (v) => { state[key] = typeof v === 'function' ? v(state[key] ?? (key === 'sessionState' ? null : [])) : v; };
    const setters = new Proxy({ EMPTY_CHANGES: {}, setSessions: set('sessions'), setSessionState: set('sessionState') }, { get: (t, k) => t[k] ?? (() => {}) });
    const refs = { prevItemMapRef: {}, gatesRef: { current: [] }, pendingResolveIdsRef: { current: new Set() }, changeTimerRef: {}, sessionEndTimerRef: w.timer ??= { current: null } };
    for (const m of w.sent.splice(0)) handleVisionMessage(m, refs, setters);
    clearTimeout(w.timer.current);
    return state;
  };
  return w;
}
const states = (w) => w.sent.filter((m) => m.type === 'visionState').length;
const list = (state) => state.sessions.map((s) => [s.id, s.status]);

describe('C5-A08-1: the open list of sessions', () => {
  it('keeps the sessions at a live change, takes a start and an end, and shows a binding', async () => {
    const w = world();
    const a = await w.start('agent-a');
    await pollUntil(() => states(w), 'the state after the start');
    const page = w.page();
    assert.deepEqual(list(page), [[a, 'active']], 'the start joins the list');

    w.server.scheduleBroadcast(); // any live change: an item, a gate
    await pollUntil(() => states(w), 'the state after a change');
    assert.deepEqual(list(w.page(page)), [[a, 'active']]);

    await w.bind({ featureCode: 'RD-4' });
    await pollUntil(() => states(w), 'the state after the binding');
    assert.equal(w.page(page).sessions[0].featureCode, 'RD-4');

    await w.end('agent-a');
    await pollUntil(() => states(w), 'the state after the end');
    assert.deepEqual(list(w.page(page)), [[a, 'completed']]);
  });

  it('a state without sessions empties nothing, an empty list does', () => {
    const w = world();
    const page = { sessions: [{ id: 's' }], sessionState: null };
    w.sent.push({ type: 'visionState', items: [] });
    assert.deepEqual(w.page(page).sessions, [{ id: 's' }]);
    w.sent.push({ type: 'visionState', items: [], sessions: [] });
    assert.deepEqual(w.page(page).sessions, []);
  });

  it('a message about another session leaves the shown one alone', async () => {
    const w = world();
    const a = await w.start('agent-a');
    const b = await w.start('agent-b');
    const page = w.page();
    assert.equal(page.sessionState.id, b);

    await w.call('POST /api/agent/activity', { body: { tool: 'Read', sessionId: 'agent-a', eventId: 'e1' } });
    await w.call('POST /api/agent/error', { body: { tool: 'Read', sessionId: 'agent-a', eventId: 'e2', error: 'x' } });
    await w.bind({ featureCode: 'RD-4', sessionId: 'agent-a' });
    await w.end('agent-a');
    w.page(page);
    assert.deepEqual([page.sessionState.id, page.sessionState.active, page.sessionState.toolCount, page.sessionState.errorCount, page.sessionState.featureCode], [b, true, 0, 0, null]);

    await w.call('POST /api/agent/activity', { body: { tool: 'Read', sessionId: 'agent-b', eventId: 'e1' } });
    await w.end('agent-b');
    w.page(page);
    assert.deepEqual([page.sessionState.active, page.sessionState.toolCount], [false, 1]);
    assert.notEqual(a, b);
  });
});

describe('C5-A08-2: the session that runs for a feature', () => {
  it('is found beside a later one for other work, and an ended one is never the current one', async () => {
    const w = world();
    const old = await w.start('agent-0', 'RD-4');
    await w.end('agent-0');
    const a = await w.start('agent-a', 'RD-4');
    const b = await w.start('agent-b', 'RD-5');
    assert.equal((await w.current('RD-4')).session?.id, a);
    assert.equal((await w.current('RD-5')).session?.id, b);
    await w.end('agent-a');
    const { session, lastSession, lifecycle } = await w.current('RD-4');
    assert.equal(session, null);
    assert.equal(lastSession.id, a, 'the last one is still there to go on from, under its own name');
    assert.ok(lastSession.endedAt);
    assert.equal(lifecycle.currentPhase, 'implement');
    assert.notEqual(old, a);
  });

  it('an end that names nobody ends no session of another agent when several run', async () => {
    const w = world();
    const a = await w.start('agent-a', 'RD-4');
    await w.start('agent-b', 'RD-5');
    assert.equal((await w.end()).body.sessionId, null);
    assert.equal(w.manager.getRecentSessions().filter((s) => s.status === 'active').length, 2);
    await w.end('agent-b');
    assert.equal((await w.end()).body.sessionId, a, 'with one left it is that one');
  });

  it('a binding goes to the session named, else to the one that has no work yet', async () => {
    const w = world();
    const a = await w.start('agent-a');
    const b = await w.start('agent-b', 'RD-5');
    assert.deepEqual([(await w.bind({ featureCode: 'RD-4' })).bound, (await w.current('RD-4')).session?.id], [true, a]);
    assert.deepEqual(await w.bind({ featureCode: 'RD-4' }), { already_bound: true, featureCode: 'RD-4' }, 'said again: it runs already');
    assert.equal((await w.current('RD-5')).session.id, b);
    const c = await w.start('agent-c');
    await w.start('agent-d');
    await w.bind({ featureCode: 'RD-6', sessionId: 'agent-c' });
    assert.equal((await w.current('RD-6')).session.id, c);
    assert.equal((await w.call('POST /api/session/bind', { body: { featureCode: 'RD-6', sessionId: 'nobody' } })).status, 409);
  });

  it('after a restart of Compose the one started last is still the current one, and a start goes on with its session', async () => {
    const w = world();
    const a = await w.start('agent-a', 'RD-4');
    await new Promise((done) => setTimeout(done, 5)); // two different start times
    const b = await w.start('agent-b', 'RD-5');
    w.manager.keepOpenSessions();
    const next = new SessionManager({ sessionsFile: w.sessionsFile, projectRoot: w.root });
    assert.equal(next.startSession('resume', 'agent-b').id, b);
    next.recordActivity('Read', 'reading', null, {}, [], { sessionId: 'agent-a', eventId: 'e1' });
    assert.equal(next.currentSession.id, b);
    assert.equal(next.currentSessionFor('RD-4').id, a);
    assert.equal(next.currentSession.featureCode, 'RD-5');
  });

  it('a session that goes on after a restart runs, and is nowhere the last ended one too', async () => {
    const w = world();
    const old = await w.start('agent-0', 'RD-5');
    await w.end('agent-0');
    await new Promise((done) => setTimeout(done, 5)); // two different start times
    const b = await w.start('agent-b', 'RD-5');
    w.manager.keepOpenSessions();
    assert.deepEqual([(await w.current('RD-5')).session, (await w.current('RD-5')).lastSession.id], [null, b]);
    assert.equal(await w.start('agent-b', 'RD-5'), b, 'the same agent goes on');
    const { session, lastSession } = await w.current('RD-5');
    assert.deepEqual([session.id, lastSession.id], [b, old]);
    const history = await w.call('GET /api/session/history', { query: { featureCode: 'RD-5' } });
    assert.deepEqual(history.body.sessions.map((s) => s.id), [old], 'the history of a feature is of ended sessions');
    const said = await withProjectContext({ targetRoot: w.root, dataDir: w.dataDir }, () => toolGetCurrentSession());
    assert.deepEqual([said.session.id, said.lastSession.id], [b, old]);
  });

  it('get_current_session without a feature names the running one, the ended one only as the last', async () => {
    const w = world();
    const ask = () => withProjectContext({ targetRoot: w.root, dataDir: w.dataDir }, () => toolGetCurrentSession());
    await w.start('agent-0', 'RD-4');
    await w.end('agent-0');
    const a = await w.start('agent-a', 'RD-5');
    const during = await ask();
    assert.deepEqual([during.session?.id, during.session?.endedAt], [a, null]);
    await w.end('agent-a');
    const later = await ask();
    assert.deepEqual([later.session, later.lastSession?.id], [null, a]);
  });
});
