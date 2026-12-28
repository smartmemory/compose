import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { input, setup } from './helpers/idea-workspace.js';
import { runIdeaboxCommand } from '../lib/ideabox-cli.js';

const { workspace } = input;
const comment = { workspace, author: 'human', text: 'Follow up', requestKey: 'note-001' };

test('only one writer can apply the reviewed revision, including group changes', async t => {
  const { post, change, open, read } = await setup(t);
  const { revision } = (await post(input)).body;
  assert.match(revision, /^[a-f0-9]{64}$/);
  assert.equal((await read()).revision, revision);
  const update = { workspace, revision, effort: 'M', impact: 'high' };
  for (const body of [{ workspace, priority: 'P2' }, { revision, priority: 'P0' },
    { ...update, status: 'PROMOTED' }, { ...update, impact: 'invalid' }])
    assert.equal((await change(body)).status, 400);
  assert.equal((await change({ ...update, workspace: 'other' })).status, 409);
  assert.equal((await change(update, '', 'other')).status, 409);
  const replies = await Promise.all(['P0', 'P1', 'P2'].map(priority =>
    change({ ...update, priority, cluster: 'Group ' + priority })));
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 409, 409]);
  const saved = replies.find(r => r.status === 200).body;
  assert.equal(saved.cluster, 'Group ' + saved.priority);
  assert.equal(saved.impact, 'high');
  assert.equal(saved.effort, 'M');
  assert.notEqual(saved.revision, revision);
  assert.deepEqual(await read(), saved);
  const p = await open();
  assert.equal((await p.listRecords({ kind: 'cluster' })).length, 2);
  assert.equal((await p.readEvents(saved.id)).length, 2);
});

test('a lost discussion receipt is safe across retries and intervening edits', async t => {
  const { root, post, change, read, open } = await setup(t);
  const { revision } = (await post(input)).body;
  const discuss = body => change(body, '/discuss');
  const replies = await Promise.all(Array.from({ length: 4 }, () => discuss(comment)));
  for (const reply of replies) assert.equal(reply.status, 201, JSON.stringify(reply.body));
  assert.equal(replies.filter(r => r.body.replayed === false).length, 1);
  assert.equal((await change({ workspace, revision, priority: 'P1' })).status, 409);
  const now = await read();
  assert.equal(now.discussion.length, 1);
  assert.equal((await change({ workspace, revision: now.revision, priority: 'P2' })).status, 200);
  assert.equal((await discuss({ ...comment, text: 'Changed' })).status, 409);
  assert.equal((await discuss({ ...comment, workspace: 'other' })).status, 409);
  assert.equal((await discuss({ ...comment, requestKey: '' })).status, 400);
  const receipt = (await discuss(comment)).body;
  assert.equal(receipt.replayed, true);
  assert.equal(receipt.priority, 'P2');
  assert.equal(receipt.discussion.length, 1);
  assert.equal((await discuss({ ...comment, requestKey: 'note-002' })).body.discussion.length, 2);
  const events = await (await open()).readEvents('IDEA-1');
  assert.equal(events.filter(e => e.type === 'discussed').length, 2);
  const markdown = readFileSync(join(root, 'docs/product/ideabox.md'), 'utf8');
  assert.doesNotMatch(markdown, /note-00/);
  assert.equal(markdown.match(/Follow up/g).length, 2);
});

test('CLI, HTTP and orchestrator MCP share revisions and comment receipts', async t => {
  const { session, root, post, read } = await setup(t);
  const { id, revision } = (await post(input)).body;
  const call = (client, args) => client.callTool({ name: 'review_idea', arguments: { id, workspace, ...args } });
  const reviewer = await session('reviewer');
  assert.equal((await call(reviewer, { action: 'discuss', ...comment })).isError, true);
  const client = await session('orchestrator');
  const invoke = async args => {
    const reply = await call(client, args);
    assert.ok(!reply.isError, reply.content[0].text);
    return JSON.parse(reply.content[0].text);
  };
  assert.equal((await invoke({ action: 'read' })).revision, revision);
  const edit = { action: 'edit', revision, fields: { priority: 'P1' } };
  assert.equal((await invoke(edit)).priority, 'P1');
  assert.equal((await call(client, edit)).isError, true);
  assert.equal(await runIdeaboxCommand(root, ['pri', id, 'P0', '--revision', revision]), 1);
  assert.equal(await runIdeaboxCommand(root, ['edit', id, '--revision', (await read()).revision,
    '--fields', '{"effort":"S","impact":"high"}']), 0);
  assert.equal(await runIdeaboxCommand(root, ['discuss', id, comment.text, '--request-key', comment.requestKey]), 0);
  const receipt = await invoke({ action: 'discuss', ...comment });
  assert.equal(receipt.priority, 'P1');
  assert.equal(receipt.impact, 'high');
  assert.equal(receipt.replayed, true);
  assert.equal(receipt.discussion.length, 1);
});
