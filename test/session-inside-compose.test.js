// not tree-wide: starts the server with every route, but asks only the session routes it names
/** A session inside Compose: its hooks still report with the key, and only the server says where the record of a session lies. */
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findTranscript } from '../server/agent-transcript.js';
import { project, put } from './helpers/build-work.js';
import { CODE, everyRouteServer, KEY, SESSION } from './helpers/every-route-server.js';

const compose = fileURLToPath(new URL('..', import.meta.url));

/** Runs the hooks of a session as the agent server does, in a process of its own that has the key. */
function session(server, id, { reports = 24, transcript = null } = {}) {
  const script = `import { hooksForProject } from './server/agent-hooks.js';
    import { prepareProject } from './server/project-root.js';
    const hooks = hooksForProject(prepareProject(${JSON.stringify(server.root)}), { featureCode: '${CODE}', attemptId: 'attempt-1' });
    const run = (event, input) => hooks[event][0].hooks[0]({ session_id: '${id}', ...input });
    await run('SessionStart', { source: 'startup' });
    for (let n = 0; n < ${reports}; n++) await run('PostToolUse', { tool_name: 'Read', tool_use_id: 'e' + n, tool_input: { file_path: 'docs/features/${CODE}/design.md' }, tool_response: 'x' });
    await run('SessionEnd', { reason: 'completed', transcript_path: ${JSON.stringify(transcript)} });`;
  const { port } = new URL(server.url);
  execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: compose,
    env: { PATH: process.env.PATH, HOME: server.home, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', COMPOSE_PORT: port, PORT: port, COMPOSE_TARGET: server.root, COMPOSE_API_TOKEN: KEY } });
}
const kept = server => { const folder = join(server.root, 'docs/features', CODE, 'sessions'); return existsSync(folder) ? readdirSync(folder) : []; };
const history = async (server, id) => (await server.asPerson('GET', '/api/session/history?featureCode=' + CODE)).sessions.find(one => one.agentSessionId === id);

test('a session inside Compose keeps its place in the list, its work and its journal entry', async t => {
  const server = await everyRouteServer(t);
  put(server.home, 'records/some-project/inside-1.jsonl', '{"type":"user","text":"the real record"}\n');
  put(server.home, 'other/secret', 'not a record');
  await server.changes();
  session(server, 'inside-1', { transcript: join(server.home, 'other/secret') });
  const listed = await history(server, 'inside-1');
  assert.deepEqual([listed.featureCode, listed.attemptId, listed.toolCount], [CODE, 'attempt-1', 24]);
  // The journal entry is a program of its own. A busy computer starts it late, so wait for it and not for a fixed time.
  const isJournal = what => what.includes('developer journal entry');
  const found = [];
  for (let left = 20; left && !found.some(isJournal); left--) found.push(...await server.changes(500));
  const journal = found.filter(isJournal);
  assert.equal(journal.length, 1, found.join('\n'));
  assert.ok(journal[0].includes(join(server.home, 'records/some-project/inside-1.jsonl')), journal[0]);
  // The copy in the folder of the work is the record that the server found, whatever file the caller named.
  const [copy, ...more] = kept(server);
  assert.deepEqual(more, []);
  assert.match(readFileSync(join(server.root, 'docs/features', CODE, 'sessions', copy), 'utf8'), /the real record/);
  assert.ok(!found.some(what => what.includes('other/secret')));
  // The agent of the journal and the summaries work for the server and get no key of it.
  const names = server.environmentNames();
  assert.ok(names.includes('COMPOSE_TARGET'));
  assert.deepEqual(names.filter(name => /COMPOSE_API_TOKEN/.test(name)), []);
});

test('no caller names the record, also not with the key, and a link to elsewhere is none', async t => {
  const server = await everyRouteServer(t);
  put(server.home, 'other/secret', 'not a record');
  symlinkSync(join(server.home, 'other/secret'), join(server.home, 'records/some-project/linked.jsonl'));
  await server.changes();
  for (const id of ['linked', 'without-a-record']) {
    session(server, id, { transcript: join(server.home, 'other/secret') });
    assert.ok(await history(server, id), id);
    const found = await server.changes(500);
    assert.deepEqual(found.filter(what => what.startsWith('started ') || what.includes('/sessions/')), [], id);
    assert.deepEqual(kept(server), []);
    assert.match(server.said(), new RegExp(`WARNING no record of session ${id} .*journal entry.*copy of its record`));
  }
  assert.match(server.said(), /CC_PROJECTS_ROOT/);
  // Asked directly with the key: the path of the request is not read either.
  await server.asPerson('POST', '/api/session/end', { sessionId: SESSION, transcriptPath: join(server.home, 'other/secret') });
  assert.ok((await server.changes(500)).filter(what => what.startsWith('started claude')).every(what => !what.includes('other/secret')));
});

test('only a plain id of a session finds a record, and only in the folder of Claude', t => {
  const root = project(t);
  put(root, 'records/a/one.jsonl', '1');
  put(root, 'elsewhere.jsonl', '2');
  symlinkSync(root, join(root, 'records/linked'));
  const find = id => findTranscript(id, join(root, 'records'));
  assert.equal(find('one'), join(root, 'records/a/one.jsonl'));
  for (const id of ['elsewhere', '../../elsewhere', '../a/one', 'a/one', '', null, undefined, 'one.jsonl', 'x'.repeat(200)]) assert.equal(find(id), null, String(id));
  assert.equal(findTranscript('one', join(root, 'nowhere')), null);
});
