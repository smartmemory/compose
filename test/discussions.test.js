/**
 * COMP-ROOM-IDEAS, row B-DI: a discussion belongs to one record and one version of it, holds messages, a proposed change
 * with alternatives and what is known about delivery, and ends with an outcome and a reason. It changes nothing else.
 * The real route over a disposable project with a real idea, item and gate.
 */
import { after, afterEach, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { discussionProject, mark, serve, TOKEN } from './helpers/discussion-project.js';
import { addDiscussion, setPriority } from '../lib/fluid/ideabox-ops.js';
import { applyRecordOps, listRecords, openRecord, readRecordsStore } from '../lib/records.js';
import { run } from '../lib/records-cli.js';

let project, host;
const old = process.env.COMPOSE_API_TOKEN;
before(() => { process.env.COMPOSE_API_TOKEN = TOKEN; });
after(() => { if (old === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = old; });
beforeEach(async () => { project = await discussionProject(); host = await serve(project); });
afterEach(() => { host.close(); project.remove(); });

const read = async (subject = project.idea) => (await host.get(subject)).body;
const first = async (subject) => (await read(subject)).discussions[0];
const ok = async (body) => { const answer = await host.post(body); assert.equal(answer.status, 200, JSON.stringify(answer.body)); return answer.body.id; };
const refused = async (body, words, status = 409) => { const answer = await host.post(body); assert.equal(answer.status, status, JSON.stringify(answer.body)); assert.match(answer.body.error, words); };
const start = async (subject = project.idea, more = {}) => ok({ action: 'open', mark: mark(), subject, version: (await read(subject)).mark, text: 'Should it be one file?', by: 'Mira', ...more });
const propose = async (id, subject = project.idea, more = {}) => { const m = mark(); await ok({ action: 'propose', mark: m, id, version: (await read(subject)).mark, text: 'One file for each day', alternatives: ['One file', 'No file'], ...more }); return m; };
const ideaRecord = async () => (await project.context()).provider.getRecord(project.idea.id);

test('question, proposal, alternatives and outcome are read back after a restart, with author, time and version', async () => {
  for (const subject of [project.idea, project.item]) {
    const id = await start(subject, { to: 'Tomas' });
    await ok({ action: 'message', mark: mark(), id, text: 'One is easier to send', by: 'Tomas' });
    const of = await propose(id, subject);
    await ok({ action: 'accept', mark: mark(), id, version: (await read(subject)).mark, of, alternative: 0, reason: 'Easier to send', by: 'Mira' });
    host.close();
    host = await serve(project);
    const row = await first(subject);
    assert.deepEqual(row.entries.map((e) => [e.type, e.text]), [['message', 'Should it be one file?'], ['message', 'One is easier to send'], ['proposal', 'One file for each day']]);
    assert.equal(row.entries[0].by, 'Mira (name not verified)');
    assert(Date.parse(row.entries[0].at));
    assert.deepEqual(row.entries[2].alternatives, ['One file', 'No file']);
    assert.equal(row.version.commit, project.commit);
    assert.match(row.version.record, /^[0-9a-f]{64}$/);
    assert.equal(row.current, true);
    assert.equal(row.state, 'ended');
    assert.deepEqual([row.ended.outcome, row.ended.reason, row.ended.of, row.ended.alternative], ['accepted', 'Easier to send', of, 0]);
    assert.equal(row.applied, null);
  }
});

test('nothing but the discussion is written: idea, item, status and gate stay as they were', async () => {
  const state = () => JSON.stringify(new Map([['items', host.store.getState().items], ['gates', [...host.store.gates.values()]]]).entries().toArray());
  const vision = readFileSync(join(project.dataDir, 'vision-state.json'), 'utf8');
  const [idea, before] = [await ideaRecord(), state()];
  for (const subject of [project.idea, project.item]) {
    const id = await start(subject);
    const of = await propose(id, subject);
    await ok({ action: 'accept', mark: mark(), id, version: (await read(subject)).mark, of, reason: 'Yes' });
  }
  assert.deepEqual(await ideaRecord(), idea);
  assert.equal(state(), before);
  assert.equal(host.store.gates.get('gate-1').status, 'pending');
  assert.equal(readFileSync(join(project.dataDir, 'vision-state.json'), 'utf8'), vision);
});

test('sending again after a lost answer keeps one of each, and other words under the same mark are refused', async () => {
  const { mark: version } = await read();
  const opening = { action: 'open', mark: mark(), subject: project.idea, version, text: 'Why?' };
  const id = await ok(opening);
  assert.equal(await ok(opening), id);
  await refused({ ...opening, text: 'Other' }, /other words/);
  const message = { action: 'message', mark: mark(), id, text: 'Because' };
  await ok(message); await ok(message);
  await refused({ ...message, text: 'Other' }, /other words/);
  const end = { action: 'close', mark: mark(), id, outcome: 'answered', reason: 'Clear now' };
  await ok(end); await ok(end); await ok(message);
  await refused({ ...end, outcome: 'set-aside' }, /other words/);
  const row = await first();
  assert.equal((await read()).discussions.length, 1);
  assert.equal(row.entries.length, 2);
  assert.equal(listRecords(project.dataDir, { kind: 'discussion' })[0].transitions.length, 2);
  await refused({ action: 'message', mark: mark(), id, text: 'More' }, /has ended/);
});

test('whether a message arrived is unknown until somebody notes it, and a reply does not count as that', async () => {
  const id = await start(project.idea, { to: 'Tomas' });
  await ok({ action: 'message', mark: mark(), id, text: 'Yes', by: 'Tomas' });
  let [question, reply] = (await first()).entries;
  assert.deepEqual([question.to, question.arrived, reply.to, reply.arrived], ['Tomas', null, null, null]);
  await ok({ action: 'arrived', mark: mark(), id, of: question.mark, by: 'Mira' });
  [question] = (await first()).entries;
  assert.equal(question.arrived.by, 'Mira (name not verified)');
  await refused({ action: 'arrived', mark: mark(), id, of: question.mark }, /already noted/);
  await refused({ action: 'arrived', mark: mark(), id, of: reply.mark }, /names nobody/);
});

test('a discussion stays with its version: no proposal or acceptance after the record changed, a comment does not change it', async () => {
  const id = await start();
  const of = await propose(id);
  const seen = (await read()).mark;
  await addDiscussion(await project.context(), project.idea.id, { author: 'human', text: 'A plain comment' });
  assert.equal((await read()).mark, seen);
  await setPriority(await project.context(), project.idea.id, 'P1');
  const now = await read();
  assert.notEqual(now.mark, seen);
  assert.equal(now.discussions[0].current, false);
  await refused({ action: 'propose', mark: mark(), id, version: now.mark, text: 'New' }, /since the discussion was started/);
  await refused({ action: 'accept', mark: mark(), id, version: now.mark, of, reason: 'Yes' }, /since the discussion was started/);
  await refused({ action: 'open', mark: mark(), subject: project.idea, version: seen, text: 'Late' }, /since you opened it/);
  await ok({ action: 'message', mark: mark(), id, text: 'Then it is over' });
  await ok({ action: 'close', mark: mark(), id, outcome: 'set-aside', reason: 'Changed meanwhile' });
  assert.equal((await first()).ended.outcome, 'set-aside');
});

test('a full discussion can still be accepted, applied or closed (C5)', async () => {
  const fill = (id) => { const { entries } = listRecords(project.dataDir, { kind: 'discussion' }).find((record) => record.id === id).data;
    applyRecordOps(project.dataDir, Array.from({ length: 1000 - entries.length }, (_, n) => ({ op: 'append', id, entry: { type: 'message', mark: `fill-${n}`, at: new Date().toISOString(), by: 'Mira', text: 'x', to: null } }))); };
  const id = await start();
  const of = await propose(id);
  fill(id);
  await refused({ action: 'message', mark: mark(), id, text: 'One more' }, /is full/);
  await ok({ action: 'accept', mark: mark(), id, version: (await read()).mark, of, alternative: 0, reason: 'Easier to send' });
  await setPriority(await project.context(), project.idea.id, 'P1');
  await ok({ action: 'applied', mark: mark(), id });
  assert.equal((await first()).ended.outcome, 'accepted');
  assert((await first()).applied);
  const other = await start(project.item);
  fill(other);
  await ok({ action: 'close', mark: mark(), id: other, outcome: 'set-aside', reason: 'Too long' });
});

test('an item changed by hand is another version too', async () => {
  const id = await start(project.item);
  host.store.updateItem(project.item.id, { description: 'Export, one file' });
  assert.equal((await first(project.item)).current, false);
  await refused({ action: 'propose', mark: mark(), id, version: (await read(project.item)).mark, text: 'New' }, /since the discussion was started/);
});

test('applied is noted once, only for an accepted proposal and only after the record really changed', async () => {
  const id = await start();
  const of = await propose(id);
  await refused({ action: 'applied', mark: mark(), id }, /Only an accepted/);
  await ok({ action: 'accept', mark: mark(), id, version: (await read()).mark, of, reason: 'Yes' });
  project.put('src/other.js', 'export {};\n');
  await refused({ action: 'applied', mark: mark(), id }, /Nothing has changed/);
  await setPriority(await project.context(), project.idea.id, 'P1');
  await ok({ action: 'applied', mark: mark(), id, by: 'Mira' });
  const { applied, version } = await first();
  assert.notEqual(applied.version.record, version.record);
  await refused({ action: 'applied', mark: mark(), id }, /already noted/);
});

test('writing the discussion down does not count as a change of the item, a commit does', async () => {
  const id = await start(project.item);
  const of = await propose(id, project.item);
  project.git('add', '-A');
  project.git('commit', '-qm', 'The discussion so far');
  await ok({ action: 'accept', mark: mark(), id, version: (await read(project.item)).mark, of, reason: 'Yes' });
  assert.equal((await read(project.item)).version.uncommitted, false);
  await refused({ action: 'applied', mark: mark(), id }, /Nothing has changed/);
  project.git('commit', '--allow-empty', '-qm', 'The work');
  await ok({ action: 'applied', mark: mark(), id });
});

test('another project, a missing record, no token, a phone and unusable words are refused', async () => {
  const { mark: version } = await read();
  const opening = { action: 'open', mark: mark(), subject: project.idea, version, text: 'Why?' };
  assert.equal((await host.post(opening, { id: 'other' })).status, 409);
  assert.equal((await host.get(project.idea, 'other')).status, 409);
  assert([401, 403].includes((await host.post(opening, { token: null })).status));
  await refused({ ...opening, subject: { kind: 'idea', id: 'IDEA-999' } }, /not in this project/, 404);
  assert.equal((await host.get({ kind: 'item', id: 'nobody' })).status, 404);
  assert.equal((await host.get({ kind: 'gate', id: 'gate-1' })).status, 400);
  await refused({ ...opening, text: ' ' }, /Fill in the text/, 400);
  await refused({ ...opening, text: 'x'.repeat(4001) }, /Shorten the text to 4000/, 400);
  await refused({ ...opening, status: 'approved' }, /cannot be saved/, 400);
  await refused({ action: 'message', mark: mark(), id: 'discussion:none', text: 'x' }, /not there any more/);
  assert.deepEqual(listRecords(project.dataDir), []);
  const remote = await serve(project, { remote: true });
  try { assert.equal((await remote.get(project.idea)).status, 404); assert.equal((await remote.post(opening)).status, 404); } finally { remote.close(); }
});

test('a record of another kind is no discussion, and an entry is appended, never changed', async () => {
  const id = await start();
  const { record } = openRecord(project.dataDir, { kind: 'ask', title: 'An ask', by: 'test' });
  await refused({ action: 'close', mark: mark(), id: record.id, outcome: 'answered', reason: 'x' }, /not there any more/);
  const [{ mark: used }] = listRecords(project.dataDir, { kind: 'discussion' })[0].data.entries;
  assert.throws(() => applyRecordOps(project.dataDir, [{ op: 'append', id, entry: { mark: used, text: 'Other' } }]), { code: 'exists' });
  assert.throws(() => applyRecordOps(project.dataDir, [{ op: 'append', id, entry: { text: 'No mark' } }]), { code: 'invalid' });
  assert.equal((await first()).entries[0].text, 'Should it be one file?');
});

test('a discussion written without version or entries stays readable, and what it lacks is unknown', async () => {
  const { record } = openRecord(project.dataDir, { kind: 'discussion', title: 'An old question', by: 'mira', keys: { subject: 'idea:' + project.idea.id } });
  let row = await first();
  assert.deepEqual([row.version, row.current, row.entries.length, row.entries[0].text, row.entries[0].arrived], [null, null, 1, 'An old question', null]);
  applyRecordOps(project.dataDir, [{ op: 'transition', id: record.id, to: 'done', by: 'mira' }]);
  row = await first();
  assert.deepEqual([row.state, row.ended.outcome, row.ended.reason], ['ended', null, null]);
});

test('an agent that builds or reviews may not write one from the command line', async () => {
  const env = { ...process.env, COMPOSE_SESSION_PROFILE: 'implementer', COMPOSE_SESSION_NAME: 'agent' };
  await assert.rejects(async () => run(['open', '--kind', 'discussion', '--title', 'x', '--root', project.root], { env }));
  assert.deepEqual(listRecords(project.dataDir), []);
});

test('every body, answer and the store have the shape of their contracts', async () => {
  const ajv = new Ajv({ strict: false }); addFormats(ajv);
  ajv.addSchema(JSON.parse(readFileSync('docs/features/COMP-ROOM-IDEAS/discussion-contract.json', 'utf8')), 'contract');
  const fits = (shape, value) => { const valid = ajv.getSchema(`contract#/$defs/${shape}`); assert(valid(value), shape + JSON.stringify(valid.errors)); };
  const send = async (body) => { fits('change', body); const { body: answer } = await host.post(body); fits('saved', answer); return answer.id; };
  for (const subject of [project.idea, project.item]) {
    const { mark: version } = await read(subject);
    const id = await send({ action: 'open', mark: mark(), subject, version, text: 'Why?', to: 'Tomas', by: null });
    const [{ mark: asked }] = (await first(subject)).entries;
    await send({ action: 'arrived', mark: mark(), id, of: asked });
    await send({ action: 'message', mark: mark(), id, text: 'So' });
    const of = mark();
    await send({ action: 'propose', mark: of, id, version, text: 'This', alternatives: ['That'] });
    await send({ action: 'accept', mark: mark(), id, version, of, alternative: null, reason: 'Yes' });
    if (subject.kind === 'idea') await setPriority(await project.context(), subject.id, 'P1');
    else host.store.updateItem(subject.id, { description: 'New' });
    await send({ action: 'applied', mark: mark(), id });
    fits('list', await read(subject));
  }
  fits('error', (await host.post({})).body);
  const valid = ajv.compile(JSON.parse(readFileSync('contracts/records.schema.json', 'utf8')));
  assert(valid(readRecordsStore(project.dataDir)), JSON.stringify(valid.errors));
});
