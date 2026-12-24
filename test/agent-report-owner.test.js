/**
 * COMP-V2-ACCEPTANCE-FIXES-1, A08-F1: a report of an agent belongs to the session it names, counts once, stands at its own time,
 * and is kept when no session is open. "Restart" is a new manager on the same file. Only reads are reported: no summary is asked for.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter, once } from 'node:events';
import { spawnSync } from 'node:child_process';
import express from 'express';
import { SessionManager } from '../server/session-manager.js';
import { FileWatcherServer } from '../server/file-watcher.js';
import { WorkspaceRuntime } from '../server/workspace-runtime.js';
import { pollUntil } from './helpers/poll-until.js';
import { attachActivityRoutes } from '../server/activity-routes.js';
import { attachSessionRoutes } from '../server/session-routes.js';

const ITEM = { id: 'item-1', title: 'Gate page', status: 'in_progress' };

async function open(t, items = [ITEM]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compose-report-owner-'));
  const sessionsFile = path.join(dir, 'sessions.json');
  const sent = [];
  const manager = new SessionManager({ projectRoot: dir, featureRoot: dir, sessionsFile });
  const app = express().use(express.json());
  const deps = { sessionManager: manager, scheduleBroadcast() {}, broadcastMessage: (m) => sent.push(m) };
  attachActivityRoutes(app, { ...deps, store: { updateItem() {} }, resolveItems: () => items });
  attachSessionRoutes(app, { ...deps, store: { getItemByFeatureCode: () => null }, spawnJournalAgent() {}, projectRoot: dir });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const post = async (route, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/${route}`, {
      method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify(body),
    });
    return res.json();
  };
  const read = (body) => post('agent/activity', { tool: 'Read', input: { file_path: 'docs/gate.md' }, ...body });
  const rows = () => Object.fromEntries(manager.getRecentSessions().map((s) => [s.id, s]));
  return { dir, sessionsFile, manager, sent, post, read, rows, stored: () => JSON.parse(fs.readFileSync(sessionsFile, 'utf8')) };
}

test('two agents at work: each report counts for the session it names', async (t) => {
  const s = await open(t);
  const a = (await s.post('session/start', { sessionId: 'agent-a' })).sessionId;
  const b = (await s.post('session/start', { sessionId: 'agent-b' })).sessionId;
  await s.read({ sessionId: 'agent-a', eventId: 'e1' });
  await s.read({ sessionId: 'agent-a', eventId: 'e2' });
  await s.read({ sessionId: 'agent-b', eventId: 'e1' });
  await s.post('agent/error', { tool: 'Read', sessionId: 'agent-a', eventId: 'e3', error: 'file not readable' });
  assert.equal(s.rows()[a].toolCount, 2);
  assert.equal(s.rows()[a].errors, 1);
  assert.equal(s.rows()[b].toolCount, 1);
  assert.equal(s.rows()[b].errors, 0);

  await s.post('session/end', { sessionId: 'agent-b', reason: 'done' });
  assert.equal(s.rows()[b].status, 'completed');
  assert.equal(s.rows()[a].status, 'active', 'the end of one is not the end of the other');
});

test('a report that comes twice is counted and shown once, one of a foreign session is not put on the open one', async (t) => {
  const s = await open(t);
  const mine = (await s.post('session/start', {})).sessionId;
  const first = await s.read({ sessionId: 'not-mine', attemptId: 'a1', eventId: 'e1' });
  const again = await s.read({ sessionId: 'not-mine', attemptId: 'a1', eventId: 'e1' });
  assert.equal(again.duplicate, true);
  assert.equal(again.sessionId, first.sessionId);
  assert.equal(s.rows()[mine].toolCount, 0);
  assert.equal(s.rows()[first.sessionId].toolCount, 1);
  assert.equal(s.sent.filter((m) => m.type === 'agentActivity').length, 1);
  assert.equal(s.manager.currentSession.id, mine);
});

test('a file read counts once in its session, whether it touches no roadmap item or two', async (t) => {
  for (const items of [[], [ITEM, { ...ITEM, id: 'item-2' }]]) {
    const s = await open(t, items);
    const id = (await s.post('session/start', { sessionId: 'agent-a' })).sessionId;
    await s.read({ sessionId: 'agent-a', eventId: 'e1' });
    assert.equal(s.rows()[id].reads, 1, `${items.length} items, open`);
    await s.post('session/end', { sessionId: 'agent-a' });
    assert.equal(s.rows()[id].reads, 1, `${items.length} items, ended`);
  }
});

test('reports stand at the time they happened, whatever the order they come in', async (t) => {
  const s = await open(t);
  await s.post('session/start', { sessionId: 'agent-a' });
  for (const [eventId, timestamp] of [['e2', '2026-12-24T04:20:00Z'], ['e3', '2026-12-24T04:25:00Z'], ['e1', '2026-12-24T04:05:00Z']]) {
    await s.read({ sessionId: 'agent-a', eventId, timestamp });
    await s.post('agent/error', { tool: 'Read', sessionId: 'agent-a', eventId, timestamp, error: eventId });
  }
  await s.post('session/end', { sessionId: 'agent-a' });
  const [row] = s.stored();
  assert.deepEqual(row.errors.map((e) => e.message), ['e1', 'e2', 'e3']);
  assert.equal(row.errors[0].timestamp, '2026-12-24T04:05:00.000Z');
  assert.equal(row.items['item-1'].firstTouched, '2026-12-24T04:05:00.000Z');
  assert.equal(row.items['item-1'].lastTouched, '2026-12-24T04:25:00.000Z');
  assert.deepEqual(row.blocks.map((b) => [b.startedAt.slice(11, 16), b.toolCount]), [['04:05', 1], ['04:20', 2]]);
});

test('a time that is none, or that has not come yet, is the time of arrival', async (t) => {
  const s = await open(t);
  await s.post('session/start', { sessionId: 'agent-a' });
  for (const [i, timestamp] of ['soon', '2999-01-01T00:00:00Z', undefined].entries()) {
    await s.post('agent/error', { tool: 'Read', sessionId: 'agent-a', eventId: `e${i}`, timestamp, error: 'x' });
  }
  for (const e of s.manager.currentSession.errors) assert.ok(Math.abs(Date.now() - Date.parse(e.timestamp)) < 60_000, e.timestamp);
});

test('with no session open a report is kept: under its own name, or as belonging to none', async (t) => {
  const s = await open(t);
  const named = await s.read({ sessionId: 'agent-a', eventId: 'e1' });
  const loose = await s.read({ eventId: 'e1' });
  await s.read({ eventId: 'e2' });
  assert.equal(s.rows()[named.sessionId].toolCount, 1);
  assert.equal(s.rows()[loose.sessionId].toolCount, 2);
  assert.equal(s.rows()[loose.sessionId].workType, 'no session named');
  assert.equal(s.manager.currentSession, null, 'nobody started a session');
  assert.equal(s.manager.getContext(), null, 'and there is none to go on with');
});

test('a report after the end is added to that session, once, and its end stays', async (t) => {
  const s = await open(t);
  const id = (await s.post('session/start', { sessionId: 'agent-a' })).sessionId;
  await s.read({ sessionId: 'agent-a', eventId: 'e1' });
  await s.post('session/end', { sessionId: 'agent-a', reason: 'done' });
  const { endedAt } = s.stored()[0];
  await s.read({ sessionId: 'agent-a', eventId: 'e1' });
  await s.read({ sessionId: 'agent-a', eventId: 'e2' });
  assert.equal(s.stored().length, 1);
  assert.equal(s.stored()[0].toolCount, 2);
  assert.equal(s.stored()[0].endedAt, endedAt);
  assert.equal(s.rows()[id].status, 'completed');
});

test('a session goes on over a restart of Compose with what it had', async (t) => {
  const s = await open(t);
  const id = (await s.post('session/start', { sessionId: 'agent-a' })).sessionId;
  await s.read({ sessionId: 'agent-a', eventId: 'e1' });
  s.manager.keepOpenSessions();
  const next = new SessionManager({ projectRoot: s.dir, featureRoot: s.dir, sessionsFile: s.sessionsFile });
  assert.equal(next.recordActivity('Read', 'reading', null, {}, [ITEM], { sessionId: 'agent-a', eventId: 'e1' }).duplicate, true);
  assert.equal(next.recordActivity('Read', 'reading', null, {}, [ITEM], { sessionId: 'agent-a', eventId: 'e2' }).sessionId, id);
  assert.equal(next.getRecentSessions().filter((r) => r.id === id).length, 1);
  assert.equal(next.currentSession.toolCount, 2);
  await next.endSession('done', null, 'agent-a');
  assert.equal(s.stored().length, 1);
  assert.equal(s.stored()[0].endReason, 'done');
});

test('a crash of Compose loses no report: nothing told the server that it would end', async (t) => {
  const s = await open(t);
  const a = (await s.post('session/start', { sessionId: 'agent-a' })).sessionId;
  const b = (await s.post('session/start', { sessionId: 'agent-b' })).sessionId;
  await s.read({ sessionId: 'agent-a', eventId: 'e1', timestamp: '2026-12-24T04:05:00Z' });
  await s.post('agent/error', { tool: 'Read', sessionId: 'agent-a', eventId: 'e2', timestamp: '2026-12-24T04:06:00Z', error: 'x' });
  await s.read({ sessionId: 'agent-b', eventId: 'e1' });
  await s.post('session/end', { sessionId: 'agent-b', reason: 'done' });

  const next = new SessionManager({ projectRoot: s.dir, featureRoot: s.dir, sessionsFile: s.sessionsFile });
  next.takeUpOpenSessions?.();
  const row = next.getRecentSessions().find((r) => r.id === a);
  assert.deepEqual([row.toolCount, row.errors, row.status], [1, 1, 'completed']);
  assert.equal(s.stored().find((r) => r.id === a).endedAt, '2026-12-24T04:06:00.000Z', 'the end is its last report');
  assert.equal(s.stored().find((r) => r.id === b).endReason, 'done', 'an end that was reported stays');
  assert.equal(next.recordActivity('Read', 'reading', null, {}, [ITEM], { sessionId: 'agent-a', eventId: 'e1' }).duplicate, true);
  assert.equal(next.recordActivity('Read', 'reading', null, {}, [ITEM], { sessionId: 'agent-a', eventId: 'e3' }).sessionId, a);
  assert.equal(next.currentSession.toolCount, 2);
  assert.equal(s.stored().length, 2);
});

test('the next run of Compose takes up what a crashed one left open, on a write and not on a read', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'compose-report-crash-'));
  const opened = [];
  t.after(() => {
    for (const { fileWatcher, visionServer } of opened) { fileWatcher.close(); visionServer.close(); }
    fs.rmSync(root, { recursive: true, force: true });
  });
  fs.mkdirSync(path.join(root, '.compose'));
  fs.writeFileSync(path.join(root, '.compose', 'compose.json'), JSON.stringify({ workspaceId: 'w', capabilities: { stratum: false } }));
  t.mock.method(FileWatcherServer.prototype, 'startWatching', () => {});
  const run = (options) => {
    const runtime = new WorkspaceRuntime(new EventEmitter());
    opened.push(runtime.prepare(root, undefined, options));
    return { runtime, context: opened.at(-1) };
  };
  const first = run().context.sessionManager;
  first.startSession('startup', 'agent-a');
  const { sessionId } = first.recordActivity('Read', 'reading', null, {}, [ITEM], { sessionId: 'agent-a', eventId: 'e1' });
  const { runtime, context } = run({ readOnly: true });
  assert.equal(fs.existsSync(context.sessionManager.sessionsFile), false, 'a read writes nothing');
  runtime.makeWritable(context);
  assert.equal(context.sessionManager.getRecentSessions().find((r) => r.id === sessionId)?.toolCount, 1);
});

test('a session that went quiet without an end is closed at its last report when another starts', async (t) => {
  const s = await open(t);
  await s.post('session/start', { sessionId: 'agent-a' });
  await s.read({ sessionId: 'agent-a', eventId: 'e1', timestamp: '2026-12-24T04:05:00Z' });
  s.manager.currentSession.heardAt = Date.now() - 3 * 60 * 60_000;
  await s.post('session/start', { sessionId: 'agent-b' });
  assert.equal(s.stored()[0].endReason, 'quiet');
  assert.equal(s.stored()[0].endedAt, '2026-12-24T04:05:00.000Z');
});

test('the hooks say whose report it is', { skip: spawnSync('jq', ['--version']).error && 'jq is not installed' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compose-report-hook-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // A stand-in for curl writes the body it is given instead of sending it.
  fs.writeFileSync(path.join(dir, 'curl'), '#!/bin/bash\nwhile [ $# -gt 0 ]; do [ "$1" = -d ] && echo "$2" > "$OUT.tmp" && mv "$OUT.tmp" "$OUT"; shift; done\n', { mode: 0o755 });
  const said = { session_id: 'agent-a', tool_use_id: 'e1', tool_name: 'Read', tool_input: {}, tool_response: 'x', error: 'no', source: 'startup', reason: 'done' };
  for (const [hook, eventId] of [['agent-activity', 'e1'], ['agent-error', 'e1'], ['session-start'], ['session-end']]) {
    const out = path.join(dir, hook);
    spawnSync('bash', [path.resolve(import.meta.dirname, `../scripts/${hook}-hook.sh`)], { input: JSON.stringify(said), env: { ...process.env, OUT: out, PATH: `${dir}:${process.env.PATH}` } });
    await pollUntil(() => fs.existsSync(out), `${hook} sent its report`);
    const body = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(body.sessionId, 'agent-a', hook);
    assert.equal(body.eventId, eventId, hook);
  }

  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => { bodies.push(JSON.parse(init.body)); return new Response('{}'); });
  const hooks = await import('../server/agent-hooks.js');
  for (const hook of [hooks.postToolUseHook, hooks.postToolUseFailureHook, hooks.sessionStartHook, hooks.sessionEndHook]) await hook(said);
  assert.deepEqual(bodies.map((b) => b.sessionId), Array(4).fill('agent-a'));
  assert.deepEqual(bodies.slice(0, 2).map((b) => b.eventId), ['e1', 'e1']);
});
