/**
 * COMP-ROOM-IDEAS, 2.0 row R03: a planning draft of an idea is edited and opened again without a change to the roadmap or
 * the idea. One confirmation puts it in the plan with its prerequisites and target, and a repeat makes no second item.
 * The real route over a disposable project, then the same over an enrolled one.
 */
import { after, afterEach, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { mark, researchProject, serve, TOKEN } from './helpers/research-project.js';
import { addIdea, ideaboxContext, killIdea, promoteIdea, updateIdea } from '../lib/fluid/ideabox-ops.js';
import { saveDraft } from '../lib/planning-draft.js';
import { placeDraft } from '../lib/planning-placement.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { enroll, prepareEnrollment } from '../lib/roadmap-enrollment.js';
import { listRecords } from '../lib/records.js';

let project, host;
const old = process.env.COMPOSE_API_TOKEN;
before(() => { process.env.COMPOSE_API_TOKEN = TOKEN; });
after(() => { if (old === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = old; });
beforeEach(async () => { project = await researchProject(); host = await serve(project); });
afterEach(() => { host.close(); project.remove(); });

const words = { title: 'Export the open rows with a heading', outcome: 'Nobody retypes the file', rationale: 'They need a heading', alternatives: ['Mail the rows'],
  uncertainty: 'Only one planner was asked', evidence: [{ title: 'User observation', shows: 'No heading', limits: 'One planner only', from: null }], check: 'A planner opens the file and types nothing' };
const post = (path, body) => host.post(path, { mark: mark(), ...body });
const ok = async (path, body) => { const answer = await post(path, body); assert.equal(answer.status, 200, JSON.stringify(answer.body)); return answer.body.id; };
const refused = async (body, pattern, status = 409) => { const answer = await post('/drafts', body); assert.equal(answer.status, status, JSON.stringify(answer.body)); assert.match(answer.body.error, pattern); };
const list = async () => (await host.get()).body;
const draft = async () => (await list()).drafts[0];
const idea = async () => (await project.context()).provider.getRecord(project.idea.id);
const files = () => readdirSync(join(project.root, 'docs/features')).sort().map((code) => [code, readFileSync(join(project.root, 'docs/features', code, 'feature.json'), 'utf8')]);
const roadmap = () => readFileSync(join(project.root, 'ROADMAP.md'), 'utf8');

/** A question with the idea linked and a saved draft of it. */
async function drafted(more = {}) {
  const question = await ok('/questions', { action: 'ask', text: 'Why do planners retype the file?' });
  await ok('/questions', { action: 'link', id: question, idea: project.idea.id });
  const id = await ok('/drafts', { action: 'start', idea: project.idea.id, question, ...words, ...more });
  return { question, id };
}
const placing = async (more = {}) => { const row = await draft(); return { action: 'place', id: row.id, of: row.mark, version: row.version, target: null, prerequisites: [], ...more }; };

test('a draft is edited and opened again after a restart, and the roadmap and the idea stay as they were', async () => {
  const before = [files(), roadmap(), await idea()];
  const { id, question } = await drafted();
  let row = await draft();
  assert.deepEqual([row.id, row.state, row.idea, row.question, row.current, row.saves], [id, 'draft', project.idea.id, question, true, 1]);
  await ok('/drafts', { action: 'save', id, of: row.mark, ...words, rationale: 'Better words', alternatives: ['One', 'Two'], uncertainty: null, check: 'Count the rows' });
  await refused({ action: 'save', id, of: row.mark, ...words }, /changed since you opened it/);
  host.close();
  host = await serve(project);
  row = await draft();
  assert.deepEqual([row.title, row.outcome, row.rationale, row.alternatives, row.uncertainty, row.evidence, row.check, row.saves],
    [words.title, words.outcome, 'Better words', ['One', 'Two'], null, words.evidence, 'Count the rows', 2]);
  assert.deepEqual([files(), roadmap(), await idea()], before);
  await refused({ action: 'start', idea: project.idea.id, question: null, ...words }, /already a draft/);
  await ok('/drafts', { action: 'set-aside', id, reason: 'Not now' });
  assert.deepEqual([(await draft()).state, (await draft()).closed.reason], ['set-aside', 'Not now']);
  await ok('/drafts', { action: 'reopen', id, reason: 'Now' });
  assert.equal((await draft()).state, 'draft');
  assert.deepEqual([files(), roadmap(), await idea()], before);
});

test('one confirmation makes one item with its prerequisite and target, and it traces back to the question', async () => {
  const { question } = await drafted();
  const sent = { mark: mark(), ...await placing({ target: 'RD-5', prerequisites: ['RD-4'] }) };
  await ok('/drafts', sent);
  await ok('/drafts', sent);
  const row = await draft();
  assert.equal(row.state, 'placed');
  const { data } = capture(project.root);
  assert.equal(data.features.length, 3);
  const item = data.features.find((feature) => feature.id === row.placed.code);
  assert.deepEqual([item.title, item.status, item.depends_on, item.promotedFrom], [words.title, 'PLANNED', ['RD-4'], project.idea.id]);
  assert.deepEqual(data.features.find((feature) => feature.id === 'RD-5').depends_on, [item.id]);
  assert.deepEqual([row.question, row.placed.target, row.placed.prerequisites], [question, 'RD-5', ['RD-4']]);
  assert.deepEqual((await idea()).links.filter((link) => link.type === 'promoted_to').map((link) => link.target), [item.id]);
  await refused({ ...sent, mark: mark(), target: null }, /already in the plan/);
  await refused({ action: 'save', id: row.id, of: row.mark, ...words }, /already in the plan/);
  assert.deepEqual(host.sent.map((message) => message.type), ['ideaboxUpdated', 'ideaboxUpdated']);
});

test('an item can be left unlinked on purpose', async () => {
  await drafted();
  await ok('/drafts', await placing());
  const { data } = capture(project.root);
  assert.deepEqual(data.features.map((feature) => feature.depends_on), [[], [], []]);
  assert.deepEqual([(await draft()).placed.target, (await draft()).placed.prerequisites], [null, []]);
});

test('two confirmations at once make one item', async () => {
  await drafted();
  const sent = await placing({ prerequisites: ['RD-4'] });
  const answers = await Promise.all([post('/drafts', sent), post('/drafts', sent), post('/drafts', { ...sent, prerequisites: [] })]);
  assert.deepEqual(answers.map((answer) => answer.status), [200, 200, 409]);
  assert.equal(capture(project.root).data.features.length, 3);
});

test('an interrupted confirmation is finished by the next one, without a second item', async () => {
  const { id } = await drafted();
  const row = await draft();
  const sent = { ...await placing({ target: 'RD-5', prerequisites: ['RD-4'] }), mark: mark() };
  const context = await project.context();
  const run = (deps) => placeDraft(project.root, sent, 'Mira', { context, features: capture(project.root).data.features, ...deps });
  await assert.rejects(run({ afterItem() { throw Error('power cut'); } }), /power cut/);
  assert.equal((await draft()).state, 'placing');
  assert.equal(capture(project.root).data.features.length, 3);
  await refused({ ...sent, mark: mark(), target: null }, /was already made/);
  await refused({ action: 'save', id, of: row.mark, ...words, title: 'Other' }, /was already made/);
  await refused({ action: 'set-aside', id, reason: 'No' }, /was already made/);
  await ok('/drafts', { ...sent, mark: mark() });
  const { data } = capture(project.root);
  assert.equal(data.features.length, 3);
  assert.deepEqual(data.features.find((feature) => feature.id === 'RD-5').depends_on, [(await draft()).placed.code]);
  assert.equal((await draft()).state, 'placed');
});

test('a circle, finished work, an unknown item and an older version are refused before anything is written', async () => {
  await drafted();
  project.put('docs/features/RD-6/feature.json', JSON.stringify({ code: 'RD-6', description: 'After five', status: 'PLANNED', links: [{ kind: 'depends_on', to_code: 'RD-5' }] }));
  project.put('docs/features/RD-7/feature.json', JSON.stringify({ code: 'RD-7', description: 'Over', status: 'COMPLETE' }));
  const before = files();
  const stale = await placing();
  const place = async (more, words, status) => refused(await placing(more), words, status);
  await place({ target: 'RD-5', prerequisites: ['RD-6'] }, /RD-5 waits for the new item, the new item waits for RD-6, RD-6 waits for RD-5\./);
  await place({ target: 'RD-5', prerequisites: ['RD-5'] }, /RD-5 waits for the new item, the new item waits for RD-5\./);
  await place({ target: 'RD-7' }, /not open work/);
  await place({ prerequisites: ['RD-99'] }, /not open work/);
  await place({ of: mark() }, /changed since you opened it/);
  const plan = (await host.get('/plan')).body.features;
  assert.deepEqual(plan.map((row) => row.id).sort(), ['RD-4', 'RD-5', 'RD-6']);
  assert.deepEqual(plan.find((row) => row.id === 'RD-6').needs, ['RD-5']);
  await updateIdea(await project.context(), project.idea.id, { title: 'Another idea now' });
  assert.equal((await draft()).current, false);
  await refused(stale, /idea has changed/);
  await refused(await placing(), /idea has changed/);
  assert.deepEqual(files(), before);
  assert.equal((await draft()).state, 'draft');
});

test('a killed idea, an idea in the plan already and a question without the idea are refused', async () => {
  const question = await ok('/questions', { action: 'ask', text: 'Something else' });
  await refused({ action: 'start', idea: project.idea.id, question, ...words }, /not linked to this question/, 400);
  await refused({ action: 'start', idea: 'IDEA-99', question: null, ...words }, /not in this project/, 400);
  await refused({ action: 'start', idea: project.idea.id, question: null, ...words, title: ' ' }, /Fill in the title/, 400);
  await refused({ action: 'start', idea: project.idea.id, question: null, ...words, evidence: [{ title: 'x', shows: 'y', limits: null, from: mark() }] }, /evidence/, 400);
  await drafted();
  await promoteIdea(await project.context(), project.idea.id, 'RD-9');
  await refused(await placing(), /already in the plan/);
  await killIdea(await project.context(), project.ideas[1], 'No');
  await refused({ action: 'start', idea: project.ideas[1], question: null, ...words }, /killed/);
});

test('only this project writes a draft, and every answer keeps the contract', async () => {
  const ajv = addFormats(new Ajv({ allErrors: true, strict: false }));
  ajv.addSchema(JSON.parse(readFileSync(new URL('../docs/features/COMP-ROOM-IDEAS/research-contract.json', import.meta.url), 'utf8')), 'c');
  const fits = (name, value) => { const valid = ajv.getSchema('c#/$defs/' + name); assert(valid(value), name + JSON.stringify(valid.errors)); };
  const start = { action: 'start', mark: mark(), idea: project.idea.id, question: null, ...words };
  fits('draftChange', start);
  assert([401, 403].includes((await host.post('/drafts', start, { token: null })).status));
  assert.equal((await host.post('/drafts', start, { id: 'other' })).status, 409);
  fits('saved', (await host.post('/drafts', start)).body);
  fits('list', await list());
  fits('plan', (await host.get('/plan')).body);
  const sent = { mark: mark(), ...await placing({ target: 'RD-5', prerequisites: ['RD-4'] }) };
  fits('draftChange', sent);
  fits('saved', (await host.post('/drafts', sent)).body);
  fits('list', await list());
});

test('in an enrolled project the plan itself takes the item, its prerequisite and the target once', async (t) => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'test-draft-')));
  const root = join(parent, 'sample');
  const prior = process.env.COMPOSE_ROADMAP_POLICY;
  t.after(() => { rmSync(parent, { recursive: true, force: true }); if (prior == null) delete process.env.COMPOSE_ROADMAP_POLICY; else process.env.COMPOSE_ROADMAP_POLICY = prior; });
  mkdirSync(join(root, '.compose'), { recursive: true });
  mkdirSync(join(root, 'docs/features'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ paths: { roadmap: 'docs/ROADMAP.md' } }));
  writeFileSync(join(root, 'docs/ROADMAP.md'), '### FIX-1 — Keep source\n**Status:** PLANNED\n\n### FIX-2 — Second\n**Status:** PLANNED\n');
  const review = { decisions: { sourceRevision: capture(root).data.revision }, work: [] };
  const { receipt, config } = prepareEnrollment(root, review);
  enroll(root, review, receipt.digest);
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({ root, workspace: 'sample', actor: 'planner', projects: { sample: { records: config.products[0].projects[0].records } } });
  const context = await ideaboxContext(root);
  const { record } = await addIdea(context, { title: 'Explore an approach', body: 'Source' });
  const id = saveDraft(root, { action: 'start', mark: mark(), idea: record.handle, question: null, ...words }, record, 'Mira');
  const stored = () => listRecords(join(root, '.compose/data'), { kind: 'discussion' }).find((row) => row.id === id);
  const first = stored().data.entries[0];
  const rows = () => capture(root).data.features;
  const at = (code) => rows().find((row) => row.code === code);
  const sent = () => ({ action: 'place', mark: mark(), id, of: first.mark, version: first.version, target: at('FIX-2').id, prerequisites: [at('FIX-1').id] });
  const run = (deps) => placeDraft(root, sent(), 'Mira', { context, features: rows(), ...deps });
  await assert.rejects(run({ afterItem() { throw Error('power cut'); } }), /power cut/);
  await run();
  const placed = stored().data.entries.at(-1);
  assert.equal(rows().length, 3);
  const item = at(placed.code);
  assert.deepEqual([item.title, item.promotedFrom, item.commitment, item.depends_on, at('FIX-2').depends_on], [words.title, record.handle, 'backlog', [at('FIX-1').id], [item.id]]);
  await run();
  assert.equal(rows().length, 3);
  assert.equal(capture(root).history.events.length, 2);
});
