import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { input, setup } from './helpers/idea-workspace.js';
import { runIdeaboxCommand } from '../lib/ideabox-cli.js';

const { workspace } = input;

test('reviewed removal and restoration preserve history and reject stale requests under the writer', async t => {
  const { post, change, read, open } = await setup(t);
  const { revision, id } = (await post(input)).body;
  const reason = 'Duplicate of release notes';
  const first = { workspace, revision, reason };
  assert.equal((await change(first, '/kill', 'other')).status, 409);
  assert.equal((await change({ ...first, workspace: 'other' }, '/kill')).status, 409);
  for (const invalid of [{ workspace, reason }, { revision, reason }, { ...first, reason: [] }, { ...first, id }])
    assert.equal((await change(invalid, '/kill')).status, 400);
  const replies = await Promise.all(['P0', 'P1'].map(priority => change({ workspace, revision, priority })));
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 409]);
  assert.equal((await change(first, '/kill')).status, 409);
  const active = await read();
  const kill = { ...first, revision: active.revision };
  const removals = await Promise.all([kill, kill].map(body => change(body, '/kill')));
  assert.deepEqual(removals.map(r => r.status).sort(), [200, 409]);
  const removed = removals.find(r => r.status === 200).body;
  assert.equal(removed.killedReason, reason);
  assert.equal((await change({ reason: 'Legacy retry' }, '/kill')).body.killedReason, reason);
  const restore = { workspace, revision: removed.revision };
  assert.equal((await change({ workspace, revision }, '/resurrect')).status, 409);
  const restored = await change(restore, '/resurrect');
  assert.equal(restored.status, 200);
  const current = restored.body;
  assert.equal(current.status, 'NEW');
  assert.equal(current.priority, active.priority);
  assert.equal(current.killedReason, '');
  assert.equal(current.restorations.length, 1);
  const [past] = current.restorations;
  assert.equal(past.reason, reason);
  assert.ok(Date.parse(past.restoredAt) >= Date.parse(past.killedAt));
  assert.equal((await change(restore, '/resurrect')).status, 409);
  assert.equal((await change(kill, '/kill')).status, 409);
  const store = await open();
  await assert.rejects(store.updateRecord(id, { restorations: [] }));
  assert.deepEqual((await read()).restorations, [past]);
});

test('CLI and scoped MCP lifecycle decisions keep previous cycles after a new removal', async t => {
  const { root, post, session, read } = await setup(t);
  const { id, revision } = (await post(input)).body;
  const client = await session('orchestrator');
  const invoke = args => client.callTool({ name: 'review_idea', arguments: { id, workspace, ...args } });
  const response = await invoke({ action: 'kill', revision, reason: 'Obsolete' });
  assert.ok(!response.isError, response.content[0].text);
  const killed = JSON.parse(response.content[0].text);
  assert.equal(killed.status, 'KILLED');
  assert.equal(await runIdeaboxCommand(root, ['resurrect', id, '--revision', revision]), 1);
  assert.equal(await runIdeaboxCommand(root, ['resurrect', id, '--revision', killed.revision]), 0);
  assert.equal(await runIdeaboxCommand(root, ['kill', id, 'Second reason', '--revision', revision]), 1);
  assert.equal(await runIdeaboxCommand(root, ['kill', id, 'Second reason', '--revision', (await read()).revision]), 0);
  const latest = JSON.parse((await invoke({ action: 'read' })).content[0].text);
  assert.equal((await invoke({ action: 'resurrect', revision: killed.revision })).isError, true);
  const back = await invoke({ action: 'resurrect', revision: latest.revision });
  assert.ok(!back.isError, back.content[0].text);
  assert.deepEqual((await read()).restorations.map(entry => entry.reason), ['Obsolete', 'Second reason']);
});

test('restoring a previously promoted idea keeps the destination, source, discussion and original decision', async t => {
  const { post, change, read } = await setup(t);
  await post(input);
  assert.equal((await change({ workspace, text: 'Recorded rationale', author: 'editor', requestKey: 'test-note-01' }, '/discuss')).status, 201);
  const promotion = await change({ featureCode: 'TEST-IDEA-1' }, '/promote');
  assert.equal(promotion.status, 200);
  const before = await read();
  const retired = await change({ workspace, revision: before.revision, reason: 'Covered by existing work' }, '/kill');
  assert.equal(retired.status, 200);
  const restored = await change({ workspace, revision: retired.body.revision }, '/resurrect');
  assert.equal(restored.status, 200);
  const after = await read();
  assert.equal(after.id, before.id);
  assert.equal(after.promotedTo, 'TEST-IDEA-1');
  assert.equal(after.status, before.status, 'its feature exists, so it is promoted again');
  assert.equal(after.source, input.source);
  assert.deepEqual(after.discussion, before.discussion);
  assert.equal(after.restorations[0].reason, 'Covered by existing work');
});

test('restoring a promoted idea whose feature is gone makes it new again', async t => {
  const { root, post, change, read } = await setup(t);
  await post(input);
  assert.equal((await change({ featureCode: 'TEST-IDEA-1' }, '/promote')).status, 200);
  const retired = await change({ workspace, revision: (await read()).revision, reason: 'Dropped' }, '/kill');
  rmSync(join(root, 'docs/features/TEST-IDEA-1'), { recursive: true });
  assert.equal((await change({ workspace, revision: retired.body.revision }, '/resurrect')).status, 200);
  assert.equal((await read()).status, 'NEW');
  assert.equal((await read()).restorations.length, 1);
});
