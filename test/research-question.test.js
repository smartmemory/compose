/**
 * COMP-ROOM-IDEAS, 2.0 row R02: a question is looked into before any idea or feature exists. It keeps its evidence with
 * its limits, a finding that can be edited, what is still open and the ideas that came out of it. The real route over a
 * disposable project with two ideas, one user observation and an interview file.
 */
import { after, afterEach, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { INTERVIEW, mark, researchProject, serve, TOKEN } from './helpers/research-project.js';
import { applyRecordOps, listRecords } from '../lib/records.js';

let project, host;
const old = process.env.COMPOSE_API_TOKEN;
before(() => { process.env.COMPOSE_API_TOKEN = TOKEN; });
after(() => { if (old === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = old; });
beforeEach(async () => { project = await researchProject(); host = await serve(project); });
afterEach(() => { host.close(); project.remove(); });

const send = (body) => host.post('/questions', { mark: mark(), ...body });
const ok = async (body) => { const answer = await send(body); assert.equal(answer.status, 200, JSON.stringify(answer.body)); return answer.body.id; };
const refused = async (body, words, status = 409) => { const answer = await send(body); assert.equal(answer.status, status, JSON.stringify(answer.body)); assert.match(answer.body.error, words); };
const ask = (text = 'Why do planners retype the file?') => ok({ action: 'ask', text, by: 'Mira' });
const question = async (id) => (await host.get()).body.questions.find((row) => row.id === id);

test('a question stands on its own, with evidence and its limits, and is read back after a restart', async () => {
  const id = await ask();
  await ok({ action: 'evidence', id, source: 'observation', name: project.observation, shows: 'The heading is missing', limits: 'One planner only', by: 'Mira' });
  await ok({ action: 'evidence', id, source: 'document', name: INTERVIEW, shows: 'One row for each order was expected' });
  await ok({ action: 'evidence', id, source: 'note', shows: 'Two people said so on the phone', limits: 'Not written down' });
  await ok({ action: 'finding', id, of: null, text: 'They need a heading' });
  await ok({ action: 'unresolved', id, text: 'Does it matter outside the warehouse?' });
  await ok({ action: 'next', id, of: null, text: 'Ask two more planners' });
  host.close();
  host = await serve(project);
  const row = await question(id);
  assert.deepEqual([row.state, row.text, row.by, row.finding.text, row.next.text], ['open', 'Why do planners retype the file?', 'Mira (name not verified)', 'They need a heading', 'Ask two more planners']);
  assert.deepEqual(row.evidence.map((e) => [e.source, e.shows, e.limits]), [
    ['observation', 'The heading is missing', 'One planner only'], ['document', 'One row for each order was expected', null], ['note', 'Two people said so on the phone', 'Not written down']]);
  assert.deepEqual([row.evidence[0].observation.happened, row.evidence[0].observation.feature], ['The file had 240 rows and no heading', 'RD-4']);
  assert.equal(row.evidence[1].title, 'rd-4.md');
  assert.equal(row.evidence[1].changed, false);
  assert.deepEqual(row.unresolved.map((u) => [u.text, u.answer]), [['Does it matter outside the warehouse?', null]]);
  assert.deepEqual(row.ideas, []);
});

test('an edited finding keeps the earlier one, and an edit of an older version is refused', async () => {
  const id = await ask();
  const first = mark(), second = mark();
  await ok({ action: 'finding', mark: first, id, of: null, text: 'First' });
  await ok({ action: 'finding', mark: second, id, of: first, text: 'Second' });
  await refused({ action: 'finding', id, of: first, text: 'Third' }, /changed since you opened it/);
  await refused({ action: 'finding', id, of: null, text: 'Third' }, /changed since you opened it/);
  const row = await question(id);
  assert.deepEqual([row.finding.text, row.finding.mark, row.earlier.map((e) => e.text)], ['Second', second, ['First']]);
});

test('an unresolved question stays with the question when it is closed, until somebody answers it', async () => {
  const id = await ask();
  const of = mark();
  await ok({ action: 'unresolved', mark: of, id, text: 'Who else?' });
  await ok({ action: 'close', id, reason: 'Enough for now' });
  let row = await question(id);
  assert.deepEqual([row.state, row.closed.reason, row.unresolved[0].answer], ['closed', 'Enough for now', null]);
  await refused({ action: 'answer', id, of, text: 'Sales' }, /is closed/);
  await ok({ action: 'reopen', id, reason: 'Sales wrote back' });
  await ok({ action: 'answer', id, of, text: 'Sales' });
  await refused({ action: 'answer', id, of, text: 'Nobody' }, /already answered/);
  row = await question(id);
  assert.deepEqual([row.state, row.closed, row.unresolved[0].answer.text], ['open', null, 'Sales']);
});

test('a full question can still be closed (C5)', async () => {
  const id = await ask(), entry = (n) => ({ type: 'unresolved', mark: `fill-${n}`, text: 'x', at: new Date().toISOString(), by: 'Mira' });
  applyRecordOps(project.dataDir, Array.from({ length: 999 }, (_, n) => ({ op: 'append', id, entry: entry(n) })));
  await refused({ action: 'unresolved', id, text: 'One more' }, /is full/);
  await ok({ action: 'close', id, reason: 'Enough for now' });
  assert.equal((await question(id)).state, 'closed');
  await refused({ action: 'reopen', id, reason: 'Again' }, /is full/);
});

test('ideas are linked and taken out again without a change to the idea', async () => {
  const before = await Promise.all(project.ideas.map(async (idea) => (await project.context()).provider.getRecord(idea)));
  const id = await ask();
  for (const idea of project.ideas) await ok({ action: 'link', id, idea });
  assert.deepEqual((await question(id)).ideas, project.ideas);
  await refused({ action: 'link', id, idea: project.ideas[0] }, /already linked/);
  await refused({ action: 'link', id, idea: 'IDEA-99' }, /not in this project/, 400);
  await ok({ action: 'unlink', id, idea: project.ideas[0] });
  assert.deepEqual((await question(id)).ideas, [project.ideas[1]]);
  assert.deepEqual(await Promise.all(project.ideas.map(async (idea) => (await project.context()).provider.getRecord(idea))), before);
});

test('a source opens where the question names it, and a change since then is said', async () => {
  const id = await ask();
  const of = mark();
  await ok({ action: 'evidence', mark: of, id, source: 'document', name: INTERVIEW, shows: 'One row each' });
  const path = '/source?' + new URLSearchParams({ id, evidence: of });
  assert.match((await host.get(path)).body.text, /one row for each open order/);
  project.put(INTERVIEW, 'Other words');
  assert.equal((await question(id)).evidence[0].changed, true);
  assert.deepEqual([(await host.get(path)).body.text, (await host.get(path)).body.changed], ['Other words', true]);
  assert.equal((await host.get('/source?' + new URLSearchParams({ id, evidence: mark() }))).status, 404);
  for (const name of ['.env', '../outside.md', 'docs/none.md']) await refused({ action: 'evidence', id, source: 'document', name, shows: 'x' }, /was not found/, 400);
  await refused({ action: 'evidence', id, source: 'observation', name: 'observation:none', shows: 'x' }, /observation/, 400);
  await ok({ action: 'drop', id, of });
  assert.deepEqual((await question(id)).evidence, []);
  await refused({ action: 'drop', id, of }, /changed since you opened it/);
});

test('correcting the words of evidence keeps its source, and what the document said when it was attached', async () => {
  const id = await ask();
  const [first, note] = [mark(), mark()];
  await ok({ action: 'evidence', mark: first, id, source: 'document', name: INTERVIEW, shows: 'One row each' });
  await ok({ action: 'evidence', mark: note, id, source: 'note', shows: 'By phone' });
  project.put(INTERVIEW, 'Other words');
  await refused({ action: 'evidence', id, of: first, source: 'note', shows: 'x' }, /changed since you opened it/);
  await ok({ action: 'evidence', id, of: first, source: 'document', shows: 'One row each', limits: 'Only one team' });
  await ok({ action: 'evidence', id, of: note, source: 'note', shows: 'By phone, twice' });
  const { evidence } = await question(id);
  assert.deepEqual(evidence.map((e) => [e.title, e.shows, e.limits, e.changed]), [['rd-4.md', 'One row each', 'Only one team', true], [null, 'By phone, twice', null, null]]);
});

test('sending again keeps one, other words under the same mark are refused, and only this project may write', async () => {
  const asked = { action: 'ask', mark: mark(), text: 'Why?' };
  const id = await ok(asked);
  assert.equal(await ok(asked), id);
  await refused({ ...asked, text: 'Other' }, /other words/);
  const finding = { action: 'finding', mark: mark(), id, of: null, text: 'So' };
  await ok(finding); await ok(finding);
  await refused({ ...finding, text: 'Other' }, /other words/);
  assert.equal((await host.get()).body.questions.length, 1);
  assert.equal(listRecords(project.dataDir, { kind: 'discussion' })[0].data.entries.length, 2);
  assert.equal((await host.post('/questions', { ...asked, mark: mark() }, { id: 'other' })).status, 409);
  assert.equal((await host.get('', 'other')).status, 409);
  assert([401, 403].includes((await host.post('/questions', { ...asked, mark: mark() }, { token: null })).status));
  await refused({ action: 'finding', id: 'discussion:none', of: null, text: 'x' }, /not there any more/);
  await refused({ action: 'ask', text: ' ' }, /Fill in the text/, 400);
  host.close();
  host = await serve(project, { remote: true });
  assert.equal((await host.get()).status, 404);
  assert.equal((await send(asked)).status, 404);
});

test('a question is no discussion of an idea, writes nothing else, and every answer keeps the contract', async () => {
  const vision = readFileSync(join(project.dataDir, 'vision-state.json'), 'utf8');
  const contract = JSON.parse(readFileSync(new URL('../docs/features/COMP-ROOM-IDEAS/research-contract.json', import.meta.url), 'utf8'));
  const ajv = addFormats(new Ajv({ allErrors: true, strict: false }));
  ajv.addSchema(contract, 'c');
  const valid = (name, data) => assert(ajv.validate('c#/$defs/' + name, data), name + ' ' + ajv.errorsText());
  const change = { action: 'ask', mark: mark(), text: 'Why?' };
  valid('questionChange', change);
  const saved = await host.post('/questions', change);
  valid('saved', saved.body);
  await ok({ action: 'evidence', id: saved.body.id, source: 'observation', name: project.observation, shows: 'x' });
  await ok({ action: 'evidence', id: saved.body.id, source: 'document', name: INTERVIEW, shows: 'x' });
  valid('list', (await host.get()).body);
  const choices = (await host.get('/choices')).body;
  valid('choices', choices);
  assert(choices.files.includes(INTERVIEW));
  assert.deepEqual(choices.observations.map((o) => o.id), [project.observation]);
  assert.equal(readFileSync(join(project.dataDir, 'vision-state.json'), 'utf8'), vision);
  const store = addFormats(new Ajv({ allErrors: true, strict: false })).compile(JSON.parse(readFileSync(new URL('../contracts/records.schema.json', import.meta.url), 'utf8')));
  assert(store(JSON.parse(readFileSync(join(project.dataDir, 'records.json'), 'utf8'))), JSON.stringify(store.errors));
});
